import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import {
  FormField,
  FormRoot,
  form,
  submit,
  validate,
  type FieldTree,
  type TreeValidationResult,
} from '@angular/forms/signals';
import { MatButtonModule } from '@angular/material/button';
import { MatDatepickerModule, type MatDatepickerInputEvent } from '@angular/material/datepicker';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { DbService } from '@services/db/db-service';
import type { AccountRow } from '@domain/accounts/account';
import { isIsoDate } from '@domain/dates/period';
import type { CategoryOption } from '@domain/imports/import-batch';
import type { CategorySuggestion } from '@domain/suggestions/category-suggestion';
import { signedCents, type MovementKind } from '@domain/transactions/new-transaction';
import { TRANSACTION_TEXT_MAX } from '@domain/transactions/transaction-edit';
import { dateToIso, isoToDate, provideEsDatepicker } from '@ui/dates/es-datepicker';
import { TEXTS } from '@ui/texts';
import { AmountField } from './amount-field';

export interface TransactionCreateData {
  /** La cuenta en la que se añade: la elegida en el menú. */
  readonly account: Pick<AccountRow, 'id' | 'name'>;
  /** Las subcategorías que se pueden asignar (`Principal › Subcategoría`). */
  readonly categories: readonly CategoryOption[];
  /** La fecha de partida, `AAAA-MM-DD`. */
  readonly today: string;
  /** En móvil ocupa la pantalla, con los botones abajo. */
  readonly fullScreen: boolean;
}

const t = TEXTS.transactions.create;
/** Lo que se espera a que se deje de escribir para proponer la categoría. */
const SUGGEST_DELAY_MS = 250;
const SUGGEST_MIN_LENGTH = 3;

interface NewMovement {
  readonly kind: MovementKind;
  readonly amount: string;
  readonly date: string;
  readonly description: string;
  readonly categoryId: string;
  readonly note: string;
}

/**
 * Alta de un movimiento a mano (T5.2, ADR-0045). La categoría se propone según el concepto y el
 * importe, como al importar (ADR-0018), hasta que el usuario elige una. Se cierra con `true` si
 * se ha guardado; «Guardar y añadir otro» lo deja abierto con el mismo tipo y la misma fecha.
 */
@Component({
  selector: 'app-transaction-create-dialog',
  host: { '[class.full-screen]': 'data.fullScreen' },
  imports: [
    AmountField,
    FormField,
    FormRoot,
    MatButtonModule,
    MatDatepickerModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    NgTemplateOutlet,
  ],
  providers: [provideEsDatepicker()],
  templateUrl: './transaction-create-dialog.html',
  styleUrl: './transaction-create-dialog.scss',
})
export class TransactionCreateDialog {
  protected readonly texts = TEXTS;
  protected readonly data = inject<TransactionCreateData>(MAT_DIALOG_DATA);
  private readonly dialogRef = inject<MatDialogRef<TransactionCreateDialog, boolean>>(MatDialogRef);
  private readonly db = inject(DbService);

  protected readonly model = signal<NewMovement>({
    kind: 'gasto',
    amount: '',
    date: this.data.today,
    description: '',
    categoryId: '',
    note: '',
  });

  /** Lo escrito en el campo de la fecha no es una fecha. */
  private readonly unreadableDate = signal(false);

  protected readonly newForm = form(
    this.model,
    (path) => {
      validate(path.amount, ({ value, valueOf }) =>
        signedCents(valueOf(path.kind), value()) === null
          ? { kind: 'amount', message: t.errors.amount }
          : null,
      );
      validate(path.date, ({ value }) =>
        this.unreadableDate() || !isIsoDate(value())
          ? { kind: 'date', message: TEXTS.transactions.edit.errors.date }
          : null,
      );
      validate(path.description, ({ value }) => {
        const description = value().trim();
        if (description === '') {
          return { kind: 'required', message: TEXTS.transactions.edit.errors.description };
        }
        return description.length > TRANSACTION_TEXT_MAX
          ? { kind: 'maxLength', message: TEXTS.transactions.edit.errors.tooLong }
          : null;
      });
      validate(path.note, ({ value }) =>
        value().trim().length > TRANSACTION_TEXT_MAX
          ? { kind: 'maxLength', message: TEXTS.transactions.edit.errors.tooLong }
          : null,
      );
    },
    {
      submission: {
        action: () => this.save(),
        onInvalid: (field) => field().errorSummary()[0]?.fieldTree().focusBoundControl(),
      },
    },
  );

  protected readonly error = signal<string | null>(null);
  /** El último guardado con «Guardar y añadir otro»: se confirma en el propio diálogo. */
  protected readonly added = signal<string | null>(null);
  protected readonly dateValue = computed(() => isoToDate(this.model().date));

  /** La categoría propuesta, mientras siga puesta. */
  protected readonly suggestion = signal<CategorySuggestion | null>(null);
  /** El usuario ha elegido la categoría (o ninguna): ya no se le propone otra. */
  private readonly chosen = signal(false);
  private addAnother = false;

  /** Aquello por lo que se propone la categoría; solo cambia si cambia el concepto o el importe. */
  private readonly toSuggest = computed(
    () => {
      const { kind, amount, description } = this.model();
      return {
        text: description.trim(),
        amountCents: signedCents(kind, amount) ?? (kind === 'gasto' ? -1 : 1),
      };
    },
    { equal: (a, b) => a.text === b.text && a.amountCents === b.amountCents },
  );

  constructor() {
    effect((onCleanup) => {
      const movement = this.toSuggest();
      if (this.chosen()) return;
      if (movement.text.length < SUGGEST_MIN_LENGTH) {
        untracked(() => this.propose(null));
        return;
      }
      const abort = new AbortController();
      const timer = setTimeout(() => void this.suggest(movement, abort.signal), SUGGEST_DELAY_MS);
      onCleanup(() => {
        clearTimeout(timer);
        abort.abort();
      });
    });
  }

  /** El error de un campo, solo cuando ya se ha pasado por él o se ha intentado guardar. */
  protected message(field: FieldTree<string>): string | null {
    const state = field();
    return state.touched() && state.invalid() ? (state.errors()[0]?.message ?? null) : null;
  }

  protected setKind(kind: MovementKind): void {
    this.newForm.kind().value.set(kind);
  }

  /** Recoge la fecha elegida en el calendario o escrita a mano. */
  protected setDate(event: MatDatepickerInputEvent<Date>): void {
    const written = (event.targetElement as HTMLInputElement).value.trim() !== '';
    this.unreadableDate.set(written && !event.value);
    if (event.value) this.newForm.date().value.set(dateToIso(event.value));
    else if (!written) this.newForm.date().value.set('');
  }

  protected chooseCategory(): void {
    this.chosen.set(true);
    this.suggestion.set(null);
  }

  protected async saveAndAddAnother(): Promise<void> {
    this.addAnother = true;
    try {
      await submit(this.newForm);
    } finally {
      this.addAnother = false;
    }
  }

  /** Si no se puede proponer nada, se guarda igual, sin propuesta. */
  private async suggest(
    movement: { readonly text: string; readonly amountCents: number },
    signal: AbortSignal,
  ): Promise<void> {
    if (movement.text.length > TRANSACTION_TEXT_MAX) return;
    let suggestion: CategorySuggestion | null = null;
    try {
      const request = { accountId: this.data.account.id, movements: [movement] };
      suggestion = (await this.db.suggestCategories(request, signal))[0] ?? null;
    } catch {
      // Sin propuesta: la categoría se elige a mano.
    }
    if (!signal.aborted) this.propose(suggestion);
  }

  private propose(suggestion: CategorySuggestion | null): void {
    this.suggestion.set(suggestion);
    this.newForm.categoryId().value.set(suggestion ? String(suggestion.categoryId) : '');
  }

  private async save(): Promise<TreeValidationResult> {
    const { kind, amount, date, description, categoryId, note } = this.model();
    const amountCents = signedCents(kind, amount);
    if (amountCents === null) return undefined;
    const another = this.addAnother;
    const suggestion = this.suggestion();
    this.error.set(null);
    this.added.set(null);
    try {
      await this.db.createTransaction({
        accountId: this.data.account.id,
        date,
        amountCents,
        description,
        categoryId: categoryId === '' ? null : Number(categoryId),
        categorySource: categoryId === '' ? 'ninguna' : (suggestion?.source ?? 'manual'),
        ruleId: suggestion?.source === 'regla' ? suggestion.ruleId : null,
        note,
      });
    } catch {
      this.error.set(t.saveError);
      return undefined;
    }
    if (another) this.startAnother(description.trim());
    else this.dialogRef.close(true);
    return undefined;
  }

  /** El siguiente suele ser del mismo tipo y del mismo día: solo se vacía lo demás. */
  private startAnother(saved: string): void {
    const { kind, date } = this.model();
    this.chosen.set(false);
    this.suggestion.set(null);
    this.newForm().reset({ kind, date, amount: '', description: '', categoryId: '', note: '' });
    this.added.set(saved);
    this.newForm.amount().focusBoundControl();
  }
}
