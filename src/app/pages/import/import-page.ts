import { Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { RouterLink } from '@angular/router';
import { TEXTS } from '@ui/texts';
import { AccountSelection } from '@services/accounts/account-selection';
import { DbService } from '@services/db/db-service';
import { StatementReader } from '@services/import/statement-reader';
import type { AccountRow } from '@domain/accounts/account';
import type { CategoryGroup } from '@domain/categories/category-tree';
import { BANK_PROFILES } from '@domain/imports/bank-profiles';
import { statementErrorCode } from '@domain/imports/bank-statement';
import type { CategoryOption, ImportBatchResult } from '@domain/imports/import-batch';
import {
  countSuggested,
  createDraft,
  draftErrors,
  draftToBatch,
  editDraft,
  isEdited,
  summarizeDraft,
  suggestionInUse,
  type DraftEdit,
  type DraftRow,
} from '@domain/imports/import-draft';
import { statementPeriod, type ImportedStatement } from '@domain/imports/imported-statement';
import type { LedgerFile } from '@domain/imports/ledger/ledger-file';
import { findLookalikes, type ManualMovement } from '@domain/imports/lookalike';
import { centsToInput } from '@domain/money/parse-cents';
import type { CategorySuggestion } from '@domain/suggestions/category-suggestion';
import { GettingStarted } from '@ui/getting-started/getting-started';
import { fillCount } from '@ui/format/fill-text';
import { IsoDatePipe } from '@ui/format/iso-date-pipe';
import { PeriodLabelPipe } from '@ui/format/period-label-pipe';
import { ImportHistory } from './import-history';
import { LedgerReview } from './ledger-review';
import { lookalikeText } from './lookalike-text';

type Step = 'elegir' | 'leyendo' | 'revisar' | 'libro' | 'guardado';
type RowStatus = 'new' | 'edited' | 'lookalike' | 'duplicate' | 'excluded' | 'invalid';

const t = TEXTS.imports;

/** Los textos se leen al usarlos, en el idioma de ese momento. */
const STATUS_LABELS: Readonly<Record<RowStatus, string>> = {
  get new() {
    return t.statusNew;
  },
  get edited() {
    return t.statusEdited;
  },
  get lookalike() {
    return t.statusLookalike;
  },
  get duplicate() {
    return t.statusDuplicate;
  },
  get excluded() {
    return t.statusExcluded;
  },
  get invalid() {
    return t.statusInvalid;
  },
};

const SUGGESTION_LABELS: Readonly<
  Record<CategorySuggestion['source'], { icon: string; label: string }>
> = {
  regla: {
    icon: 'rule',
    get label() {
      return t.suggestionRule;
    },
  },
  sugerencia: {
    icon: 'auto_awesome',
    get label() {
      return t.suggestionHistory;
    },
  },
};

/**
 * Importación de un extracto bancario (T6.4–T6.5): elegir la cuenta a la que se sube (ADR-0035)
 * y el fichero, revisar y corregir los movimientos en una tabla editable y guardarlos. Hasta que
 * se confirma no se escribe nada.
 */
@Component({
  selector: 'app-import-page',
  imports: [
    GettingStarted,
    ImportHistory,
    IsoDatePipe,
    LedgerReview,
    MatButtonModule,
    MatIconModule,
    MatProgressBarModule,
    PeriodLabelPipe,
    RouterLink,
  ],
  templateUrl: './import-page.html',
  styleUrl: './import-page.scss',
})
export class ImportPage {
  protected readonly texts = TEXTS;
  protected readonly db = inject(DbService);
  private readonly reader = inject(StatementReader);
  /** La cuenta de destino es la elegida en la barra lateral; cambiarla aquí la cambia allí. */
  protected readonly accounts = inject(AccountSelection);

  protected readonly banks = BANK_PROFILES.map((profile) => profile.institution).join(', ');

  protected readonly step = signal<Step>('elegir');
  protected readonly error = signal<string | null>(null);
  protected readonly saving = signal(false);
  protected readonly statement = signal<ImportedStatement | null>(null);
  protected readonly categories = signal<readonly CategoryOption[]>([]);
  protected readonly result = signal<ImportBatchResult | null>(null);
  private readonly draft = signal<readonly DraftRow[]>([]);
  /** Lo añadido a mano en la cuenta de destino, por si el fichero lo trae también (ADR-0046). */
  protected readonly manual = signal<readonly ManualMovement[]>([]);
  /** La cuenta a la que se sube el extracto que se revisa: la elegida al leerlo. */
  protected readonly target = signal<AccountRow | null>(null);
  /** El libro de gastos que se revisa (ADR-0037), con lo que ya hay guardado de él. */
  protected readonly ledger = signal<{
    readonly file: LedgerFile;
    readonly tree: readonly CategoryGroup[];
    readonly existing: readonly string[];
    readonly remembered: Readonly<Record<string, number>>;
  } | null>(null);

  /** El extracto es de otro banco que la cuenta: puede que se haya elegido la que no es. */
  protected readonly bankMismatch = computed(() => {
    const institution = this.target()?.institution;
    const statement = this.statement();
    return !!institution && !!statement && institution !== statement.institution;
  });

  /** El mes del extracto si cae entero en uno; si abarca varios se muestra el intervalo. */
  protected readonly period = computed(() => {
    const statement = this.statement();
    return statement ? statementPeriod(statement) : null;
  });

  /** El movimiento a mano al que se parece cada fila, según lo que dice el banco. */
  private readonly lookalikes = computed(() =>
    findLookalikes(
      this.draft().map(({ movement, duplicate }) => ({
        date: movement.opDate,
        amountCents: movement.amountCents,
        duplicate,
      })),
      this.manual(),
    ),
  );
  /** El aviso de los parecidos que se van a guardar; `null` si no queda ninguno. */
  protected readonly lookalikeNotice = computed(() => {
    const lookalikes = this.lookalikes();
    const count = this.draft().filter((row, i) => row.included && lookalikes[i]).length;
    return count === 0 ? null : fillCount(t.lookalikes, count);
  });

  protected readonly rows = computed(() => {
    const lookalikes = this.lookalikes();
    return this.draft().map((row, index) => {
      const errors = draftErrors(row);
      const lookalike = lookalikes[index];
      const status = rowStatus(row, errors.length > 0, !!lookalike);
      const suggestion = suggestionInUse(row);
      return {
        row,
        status,
        statusLabel: STATUS_LABELS[status],
        suggestion: suggestion && SUGGESTION_LABELS[suggestion.source],
        lookalike: lookalike ? lookalikeText(lookalike) : null,
        edited: isEdited(row),
        descriptionInvalid: errors.includes('description'),
        amountInvalid: errors.includes('amount'),
        noteInvalid: errors.includes('note'),
      };
    });
  });

  protected readonly summary = computed(() => summarizeDraft(this.draft()));
  protected readonly suggested = computed(() => countSuggested(this.draft()));
  protected readonly canSave = computed(
    () => !this.saving() && this.summary().invalid === 0 && this.summary().toSave > 0,
  );

  protected async choose(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    // Permite volver a elegir el mismo fichero tras un error o una cancelación.
    input.value = '';
    const target = this.accounts.account();
    if (!file || !target) return;

    this.error.set(null);
    this.step.set('leyendo');
    try {
      const read = await this.reader.readFile(file);
      if (!this.db.ready()) await this.db.openLocal();
      this.manual.set(await this.db.manualMovements(target.id));
      if (read.kind === 'libro') {
        await this.openLedger(read.ledger, target);
        return;
      }
      const statement = read.statement;
      const [existing, categories, suggestions, descriptions] = await Promise.all([
        this.db.existingHashes(statement.movements.map((movement) => movement.dedupeHash)),
        this.db.categoryOptions(),
        this.suggestions(statement, target.id),
        this.descriptions(statement),
      ]);
      this.target.set(target);
      this.statement.set(statement);
      this.categories.set(categories);
      this.draft.set(createDraft(statement, new Set(existing), suggestions, descriptions));
      this.step.set('revisar');
    } catch (error) {
      this.error.set(t.errors[statementErrorCode(error) ?? 'desconocido']);
      this.step.set('elegir');
    }
  }

  /** Prepara la importación del libro: lo ya guardado, las categorías y las de cada bloque. */
  private async openLedger(file: LedgerFile, target: AccountRow): Promise<void> {
    const [existing, tree, remembered] = await Promise.all([
      this.db.existingHashes(file.movements.map((movement) => movement.dedupeHash)),
      this.db.categoryTree(),
      this.db.ledgerCategories().catch(() => ({})),
    ]);
    this.target.set(target);
    this.ledger.set({ file, tree, existing, remembered });
    this.step.set('libro');
  }

  /** El libro se ha guardado: se ve en la cuenta en la que se ha guardado. */
  protected ledgerSaved(result: ImportBatchResult): void {
    const target = this.target();
    if (target) this.accounts.select(target.id);
    this.result.set(result);
    this.ledger.set(null);
    this.step.set('guardado');
  }

  /** Las categorías propuestas (ADR-0018). Si fallan, se revisa igual, sin propuestas. */
  private async suggestions(
    statement: ImportedStatement,
    accountId: number,
  ): Promise<readonly (CategorySuggestion | null)[]> {
    try {
      return await this.db.suggestCategories({
        accountId,
        movements: statement.movements.map((movement) => ({
          text: movement.description,
          amountCents: movement.amountCents,
        })),
      });
    } catch {
      return [];
    }
  }

  /** Los conceptos que dejan las reglas de concepto (ADR-0024). Si fallan, los del banco. */
  private async descriptions(statement: ImportedStatement): Promise<readonly string[]> {
    try {
      return await this.db.rewriteDescriptions(
        statement.movements.map((movement) => movement.description),
      );
    } catch {
      return [];
    }
  }

  protected edit(index: number, change: DraftEdit): void {
    this.draft.update((rows) => editDraft(rows, index, change));
  }

  protected setCategory(index: number, value: string): void {
    this.edit(index, { categoryId: value === '' ? null : Number(value) });
  }

  /** Devuelve el concepto y el importe a lo que dice el banco. */
  protected restore(index: number, row: DraftRow): void {
    this.edit(index, {
      description: row.movement.description,
      amountText: centsToInput(row.movement.amountCents),
    });
  }

  protected async save(): Promise<void> {
    const statement = this.statement();
    const target = this.target();
    if (!statement || !target || !this.canSave()) return;

    this.error.set(null);
    this.saving.set(true);
    try {
      this.result.set(await this.db.commitImport(draftToBatch(statement, this.draft(), target.id)));
      // Lo importado se ve en la cuenta en la que se ha guardado.
      this.accounts.select(target.id);
      this.step.set('guardado');
    } catch {
      this.error.set(t.saveError);
    } finally {
      this.saving.set(false);
    }
  }

  /** Descarta la revisión (o el resultado) y vuelve a pedir un fichero. */
  protected reset(): void {
    this.statement.set(null);
    this.ledger.set(null);
    this.target.set(null);
    this.draft.set([]);
    this.manual.set([]);
    this.result.set(null);
    this.error.set(null);
    this.step.set('elegir');
  }
}

function rowStatus(row: DraftRow, invalid: boolean, lookalike: boolean): RowStatus {
  if (row.duplicate) return 'duplicate';
  if (!row.included) return 'excluded';
  if (invalid) return 'invalid';
  if (lookalike) return 'lookalike';
  return isEdited(row) ? 'edited' : 'new';
}
