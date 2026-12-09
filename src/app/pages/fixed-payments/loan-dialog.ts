import {
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  signal,
} from '@angular/core';
import {
  FormField,
  FormRoot,
  form,
  validate,
  type FieldTree,
  type TreeValidationResult,
} from '@angular/forms/signals';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDatepickerModule, type MatDatepickerInputEvent } from '@angular/material/datepicker';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import type { AccountRow } from '@domain/accounts/account';
import type { CategoryOption } from '@domain/imports/import-batch';
import { formatCents } from '@domain/money/format-cents';
import { addDays } from '@domain/recurring/calendar';
import { MATCH_WINDOW_DAYS, type PaymentCandidate } from '@domain/recurring/installment-match';
import {
  dueDates,
  loanPreview,
  validateLoanDraft,
  type LoanDetail,
  type LoanDraftErrors,
  type Person,
} from '@domain/recurring/loan-draft';
import type { LoanKind } from '@domain/recurring/loans';
import { DbService } from '@services/db/db-service';
import { dateToIso, isoToDate, provideEsDatepicker } from '@ui/dates/es-datepicker';
import { CentsPipe } from '@ui/format/cents-pipe';
import { TEXTS } from '@ui/texts';
import { fill } from '@ui/format/fill-text';
import { dayMonth, monthYear } from './fixed-format';
import { InstallmentSearch, type SearchRange } from './installment-search';
import {
  NEW_PERSON,
  defaultCategory,
  draftOf,
  emptyModel,
  modelOf,
  type LoanModel,
} from './loan-form';
import {
  decisions,
  linkedHere,
  mergeRows,
  pastDues,
  rowCounts,
  storedRows,
  type InstallmentRow,
} from './loan-installments';

export interface LoanDialogData {
  /** La cuenta seleccionada: de ella se paga si no se dice otra cosa. */
  readonly accountId: number;
  readonly accounts: readonly AccountRow[];
  /** La financiación que se edita; `null` al dar de alta. */
  readonly detail: LoanDetail | null;
  readonly today: string;
}

const t = TEXTS.fixedPayments.loanForm;
const KINDS: readonly LoanKind[] = ['financiacion', 'prestamo', 'hipoteca', 'aplazamiento'];
/** Con más cuotas que estas no se dibuja un cuadrado por cuota en el resumen. */
const MAX_DOTS = 60;

/**
 * Alta y edición de una financiación (ADR-0041), en dos pasos: los datos, con un resumen que se
 * calcula mientras se escriben, y, si ya hay cuotas vencidas, el movimiento que paga cada una:
 * los que se encuentran solos, los que hay que confirmar y, si falta alguno, un buscador para
 * elegirlo a mano. Se cierra con `true` si se ha guardado.
 */
@Component({
  selector: 'app-loan-dialog',
  imports: [
    CentsPipe,
    FormField,
    FormRoot,
    InstallmentSearch,
    MatButtonModule,
    MatButtonToggleModule,
    MatCheckboxModule,
    MatDatepickerModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressSpinnerModule,
  ],
  providers: [provideEsDatepicker()],
  templateUrl: './loan-dialog.html',
  styleUrl: './loan-dialog.scss',
})
export class LoanDialog {
  protected readonly t = t;
  protected readonly kinds = KINDS;
  protected readonly kindNames = TEXTS.fixedPayments.kind;
  protected readonly newPerson = NEW_PERSON;
  private readonly data = inject<LoanDialogData>(MAT_DIALOG_DATA);
  private readonly dialogRef = inject<MatDialogRef<LoanDialog, boolean>>(MatDialogRef);
  private readonly db = inject(DbService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  protected readonly detail = this.data.detail;
  protected readonly accounts = this.data.accounts;
  protected readonly title = this.detail ? t.editTitle : t.addTitle;

  protected readonly kind = signal<LoanKind>(this.detail?.draft.kind ?? 'financiacion');
  protected readonly shared = signal(
    this.detail !== null && this.detail.draft.sharedPersonId !== null,
  );
  protected readonly moreOpen = signal(false);
  protected readonly categories = signal<readonly CategoryOption[]>([]);
  protected readonly people = signal<readonly Person[]>([]);
  protected readonly step = signal<1 | 2>(1);
  protected readonly nameTaken = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly saving = signal(false);

  private readonly model = signal<LoanModel>(
    this.detail ? modelOf(this.detail.draft) : emptyModel(this.data.accountId),
  );
  /** Lo escrito en el campo de la fecha no es una fecha. */
  private readonly unreadableDate = signal(false);

  private readonly draft = computed(() => draftOf(this.model(), this.kind(), this.shared()));
  private readonly errors = computed((): LoanDraftErrors => validateLoanDraft(this.draft()));

  protected readonly loanForm = form(
    this.model,
    (path) => {
      const e = t.errors;
      validate(path.name, () => {
        if (this.nameTaken()) return { kind: 'taken', message: e.nameTaken };
        const error = this.errors().name;
        if (!error) return null;
        return { kind: error, message: error === 'tooLong' ? e.nameTooLong : e.name };
      });
      validate(path.quota, () => problem(this.errors().installmentCents, e.quota));
      validate(path.count, () => problem(this.errors().installmentsTotal, e.count));
      validate(path.firstDueDate, () =>
        this.unreadableDate()
          ? { kind: 'date', message: e.date }
          : problem(this.errors().firstDueDate, e.date),
      );
      validate(path.lender, () => problem(this.errors().lender, e.lender));
      validate(path.principal, () => problem(this.errors().principalCents, e.principal));
      validate(path.rate, () => problem(this.errors().annualRateBp, e.rate));
      validate(path.personId, () =>
        this.model().personId === NEW_PERSON ? null : problem(this.errors().sharedPerson, e.person),
      );
      validate(path.personName, () => {
        if (this.model().personId !== NEW_PERSON) return null;
        const error = this.errors().sharedPerson;
        if (!error) return null;
        return { kind: error, message: error === 'tooLong' ? e.personTooLong : e.person };
      });
      validate(path.part, () => {
        const error = this.errors().sharedCents;
        if (!error) return null;
        return { kind: error, message: error === 'tooBig' ? e.partTooBig : e.part };
      });
    },
    {
      submission: {
        action: () => this.next(),
        onInvalid: () => this.focusFirstProblem(),
      },
    },
  );

  constructor() {
    void this.db.categoryOptions().then((options) => {
      this.categories.set(options);
      if (!this.detail && this.model().categoryId === '') {
        this.loanForm.categoryId().value.set(defaultCategory(options, this.kind()));
      }
    });
    void this.db.people().then((people) => this.people.set(people));
  }

  /** El mensaje de un campo, solo cuando ya se ha tocado (o se intentó seguir). */
  protected message(field: FieldTree<string>): string | null {
    const state = field();
    return state.touched() && state.invalid() ? (state.errors()[0]?.message ?? null) : null;
  }

  protected readonly firstDueValue = computed(() => isoToDate(this.model().firstDueDate));

  protected setDate(event: MatDatepickerInputEvent<Date>): void {
    const written = (event.targetElement as HTMLInputElement).value.trim() !== '';
    this.unreadableDate.set(written && !event.value);
    this.loanForm.firstDueDate().value.set(event.value ? dateToIso(event.value) : '');
    this.loanForm.firstDueDate().markAsTouched();
  }

  protected setKind(kind: LoanKind): void {
    // Si la categoría era la propuesta para el tipo anterior, pasa a la del nuevo.
    const options = this.categories();
    if (this.model().categoryId === defaultCategory(options, this.kind())) {
      this.loanForm.categoryId().value.set(defaultCategory(options, kind));
    }
    this.kind.set(kind);
  }

  protected onNameInput(): void {
    this.nameTaken.set(false);
  }

  /* El resumen */

  protected readonly preview = computed(() => {
    const preview = loanPreview(this.draft(), this.data.today);
    if (!preview) return null;
    const draft = this.draft();
    return {
      ...preview,
      line: fill(t.previewLine, {
        count: draft.installmentsTotal,
        amount: formatCents(draft.installmentCents),
      }),
      range: fill(t.previewRange, {
        from: monthYear(draft.firstDueDate),
        to: monthYear(preview.endDate),
      }),
      dots:
        draft.installmentsTotal <= MAX_DOTS
          ? Array.from({ length: draft.installmentsTotal }, (_, k) => k < preview.pastCount)
          : null,
      nextHint:
        preview.pastCount === 0
          ? null
          : preview.pastCount === 1
            ? t.previewNextOne
            : fill(t.previewNext, { n: preview.pastCount }),
    };
  });

  protected readonly interest = computed(() => {
    const preview = this.preview();
    const draft = this.draft();
    if (!preview || preview.interestCents === null || draft.principalCents === null) {
      return t.interestHint;
    }
    return preview.interestCents === 0
      ? t.noInterest
      : fill(t.interest, {
          total: formatCents(preview.totalCents),
          principal: formatCents(draft.principalCents),
          interest: formatCents(preview.interestCents),
        });
  });

  protected readonly partHint = computed(() => {
    const draft = this.draft();
    if (this.errors().sharedCents || draft.sharedCents === null || draft.sharedCents <= 0)
      return '';
    return fill(t.partMine, { amount: formatCents(draft.installmentCents - draft.sharedCents) });
  });

  /** Si hay cuotas vencidas: entonces hay un segundo paso. */
  protected readonly hasPast = computed(() => (this.preview()?.pastCount ?? 0) > 0);

  /* Paso 2 */

  protected readonly rows = signal<readonly InstallmentRow[] | null>(null);
  /** Con qué datos se buscaron las filas: si cambian, se vuelve a buscar. */
  private rowsKey = '';
  protected readonly openSearch = signal<number | null>(null);

  protected readonly counts = computed(() => {
    const rows = this.rows();
    return rows ? rowCounts(rows) : null;
  });

  protected readonly linked = computed(() => linkedHere(this.rows() ?? []));

  /** Lo que necesita el buscador de cada cuota. */
  protected readonly context = computed(() => {
    const draft = this.draft();
    return {
      total: draft.installmentsTotal,
      cents: draft.installmentCents,
      accountId: draft.accountId,
    };
  });

  protected readonly searchedIn = computed(() =>
    fill(t.searchedIn, {
      amount: formatCents(this.draft().installmentCents),
      days: MATCH_WINDOW_DAYS,
    }),
  );

  protected readonly future = computed(() => {
    const preview = this.preview();
    if (!preview || preview.pendingCount === 0) return null;
    return preview.pendingCount === 1 ? t.futureOne : fill(t.future, { n: preview.pendingCount });
  });

  protected readonly rowViews = computed(() => {
    const rows = this.rows() ?? [];
    const draft = this.draft();
    const amount = formatCents(draft.installmentCents);
    return rows.map((row) => ({
      row,
      date: dayMonth(row.dueDate),
      quota: fill(t.quotaN, { n: row.number, total: draft.installmentsTotal }),
      missingHint: fill(t.missingHint, {
        amount,
        from: dayMonth(addDays(row.dueDate, -MATCH_WINDOW_DAYS)),
        to: dayMonth(addDays(row.dueDate, MATCH_WINDOW_DAYS)),
      }),
      movement: row.candidate ? `${row.candidate.concept} · ${dayMonth(row.candidate.date)}` : null,
    }));
  });

  protected readonly summary = computed(() => {
    const counts = this.counts();
    const rows = this.rows();
    if (!counts || !rows) return null;
    return {
      past: fill(t.summaryPast, { n: rows.length }),
      ready: fill(t.summaryReady, { n: counts.ready }),
      maybe: counts.maybe ? fill(t.summaryMaybe, { n: counts.maybe }) : null,
      missing: counts.missing ? fill(t.summaryMissing, { n: counts.missing }) : null,
    };
  });

  private async next(): Promise<TreeValidationResult> {
    if (this.hasPast()) await this.enterStep2();
    else await this.save([]);
    return undefined;
  }

  private async enterStep2(): Promise<void> {
    const draft = this.draft();
    const dues = pastDues(dueDates(draft.firstDueDate, draft.installmentsTotal), this.data.today);
    const key = JSON.stringify([
      draft.firstDueDate,
      draft.installmentCents,
      draft.installmentsTotal,
      draft.accountId,
    ]);
    this.step.set(2);
    this.focusLater('h2');
    if (this.rows() !== null && key === this.rowsKey) return;
    this.rowsKey = key;
    this.rows.set(null);
    this.openSearch.set(null);
    const known = storedRows(dues, this.detail?.installments ?? []);
    const unknown = dues.filter((_, k) => known[k] === null);
    try {
      const matches = unknown.length
        ? await this.db.proposeInstallmentLinks({
            accountId: draft.accountId,
            loanId: this.detail?.id ?? null,
            cents: draft.installmentCents,
            dues: unknown,
            hints: [draft.name, draft.lender],
          })
        : [];
      this.rows.set(mergeRows(known, matches, dues));
    } catch {
      this.rows.set(mergeRows(known, [], dues));
    }
  }

  protected back(): void {
    this.step.set(1);
    this.openSearch.set(null);
    this.focusLater('input');
  }

  protected toggleSearch(number: number): void {
    this.openSearch.update((open) => (open === number ? null : number));
  }

  protected searchRange(row: InstallmentRow): SearchRange {
    return row.status === 'missing' ? 31 : 7;
  }

  private update(number: number, change: Partial<InstallmentRow>): void {
    this.rows.update((rows) =>
      rows ? rows.map((r) => (r.number === number ? { ...r, ...change } : r)) : rows,
    );
  }

  protected confirmMaybe(row: InstallmentRow): void {
    this.update(row.number, { status: 'chosen' });
  }

  protected onLink(number: number, candidate: PaymentCandidate): void {
    this.update(number, { status: 'chosen', candidate });
    this.closeSearch(number);
  }

  protected onOffBook(number: number): void {
    this.update(number, { status: 'offBook', candidate: null });
    this.closeSearch(number);
  }

  protected onPending(number: number): void {
    this.update(number, { status: 'pending', candidate: null });
    this.closeSearch(number);
  }

  protected closeSearch(number: number): void {
    this.openSearch.set(null);
    this.focusLater(`#loan-row-${number} button`);
  }

  protected async saveWithRows(): Promise<void> {
    await this.save(decisions(this.rows() ?? []));
  }

  private async save(installments: ReturnType<typeof decisions>): Promise<void> {
    if (this.saving()) return;
    this.saving.set(true);
    this.error.set(null);
    try {
      const result = await this.db.saveLoan({
        id: this.detail?.id ?? null,
        draft: this.draft(),
        installments,
      });
      if (result.ok) {
        this.dialogRef.close(true);
        return;
      }
      this.nameTaken.set(true);
      this.step.set(1);
      this.loanForm.name().markAsTouched();
      this.focusLater('#loan-name');
    } catch {
      this.error.set(t.saveError);
    } finally {
      this.saving.set(false);
    }
  }

  private focusFirstProblem(): void {
    const e = this.errors();
    if (e.lender || e.principalCents || e.annualRateBp || e.sharedPerson || e.sharedCents) {
      this.moreOpen.set(true);
    }
    this.focusLater('[aria-invalid="true"]');
  }

  private focusLater(selector: string): void {
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus(), {
      injector: this.injector,
    });
  }
}

function problem(error: string | undefined, message: string) {
  return error ? { kind: error, message } : null;
}
