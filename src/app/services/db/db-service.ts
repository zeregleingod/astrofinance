import { InjectionToken, Service, computed, inject, signal } from '@angular/core';
import type { AccountRow, AccountUpdate, NewAccount } from '@domain/accounts/account';
import type { RestoredDatabase } from '@domain/backup/database-file';
import type {
  CategoryGroup,
  CategoryOrder,
  CategoryUpdate,
  NewCategory,
} from '@domain/categories/category-tree';
import type {
  CategoryOption,
  ImportBatchInput,
  ImportBatchResult,
} from '@domain/imports/import-batch';
import type { FixedPaymentRow, SuggestionAnswer } from '@domain/recurring/fixed-payments';
import type { InstallmentMatch, PaymentCandidate } from '@domain/recurring/installment-match';
import type {
  CandidateSearch,
  LoanDetail,
  LoanSave,
  LoanSaveResult,
  MatchRequest,
  Person,
} from '@domain/recurring/loan-draft';
import type { LoanRow, LoanStatus } from '@domain/recurring/loans';
import type { MonthReport } from '@domain/reports/month-report';
import type { SummaryOrigin } from '@domain/reports/summary-origin';
import type { TransactionRow } from '@domain/reports/transaction-row';
import type { YearReport } from '@domain/reports/year-report';
import type { NewRule, RuleChange, RuleRow, RuleUpdate } from '@domain/rules/rule';
import type {
  ConceptChange,
  ConceptRuleRow,
  ConceptRuleUpdate,
  NewConceptRule,
} from '@domain/rules/concept-rule';
import type {
  CategorySuggestion,
  SuggestionRequest,
} from '@domain/suggestions/category-suggestion';
import type { ImportRecord, ImportUndoPreview } from '@domain/imports/import-record';
import type { ManualMovement } from '@domain/imports/lookalike';
import type { NewTransaction } from '@domain/transactions/new-transaction';
import type { TransactionEdit } from '@domain/transactions/transaction-edit';
import type { ExpenseRefundOptions, ExpenseRefunds } from '@domain/transactions/refund';
import type { TransactionSplits } from '@domain/transactions/transaction-split';
import type { DbApi } from '@worker/db/db-api';
import type { RpcEndpoint } from '@worker/rpc/protocol';
import { RpcClient } from '../rpc/rpc-client';

export type DbStatus = 'cerrada' | 'abriendo' | 'lista' | 'error';
/**
 * `demo`: datos ficticios. `local`: los datos del usuario, que viven en memoria (con una copia
 * mientras dura la pestaña, ADR-0031) y se conservan descargando una copia (ADR-0010).
 */
export type DbMode = 'demo' | 'local';

export interface DbWorker extends RpcEndpoint {
  terminate(): void;
}

/** Crea el worker de BD; los tests lo sustituyen por uno en el mismo hilo. */
export const DB_WORKER_FACTORY = new InjectionToken<() => DbWorker>('DB_WORKER_FACTORY', {
  providedIn: 'root',
  factory: () => () =>
    new Worker(new URL('../../worker/db.worker', import.meta.url), { type: 'module' }),
});

/** Cargar SQLite WASM y la demo puede tardar en móviles modestos. */
const OPEN_TIMEOUT_MS = 30_000;
const OPENING = { timeoutMs: OPEN_TIMEOUT_MS };
/** Comprobar o serializar una BD grande y pasarla entre hilos tampoco es inmediato. */
const FILE_TIMEOUT_MS = 60_000;

/**
 * Fachada de la base de datos (T3.2). Toda la BD vive en un worker; aquí solo hay estado
 * de solo lectura en signals y llamadas RPC. `dataVersion` cambia cada vez que cambian los
 * datos para que las consultas dependientes se repitan.
 */
@Service()
export class DbService {
  private readonly createWorker = inject(DB_WORKER_FACTORY);
  private connection: { worker: DbWorker; client: RpcClient<DbApi> } | undefined;
  private opening: Promise<void> | undefined;
  private openingMode: DbMode | undefined;
  /** Idioma de los nombres de categoría (ADR-0028); `null`: el nombre por defecto. */
  private categoryLanguage: string | null = null;

  private readonly statusSignal = signal<DbStatus>('cerrada');
  private readonly modeSignal = signal<DbMode | null>(null);
  private readonly versionSignal = signal(0);
  private readonly userDataSignal = signal(false);
  private readonly unsavedSignal = signal(false);
  private readonly localRevisionSignal = signal(0);

  readonly status = this.statusSignal.asReadonly();
  readonly mode = this.modeSignal.asReadonly();
  readonly dataVersion = this.versionSignal.asReadonly();
  /**
   * La BD del usuario contiene algo suyo (un extracto importado, un cambio en las categorías)
   * que se perdería al abrir la demo. Tenerla abierta solo con la plantilla no cuenta.
   */
  readonly hasUserData = this.userDataSignal.asReadonly();
  /**
   * La BD del usuario tiene cambios que no están en ninguna copia descargada ni en el fichero
   * que se cargó: se perderían al cerrar la pestaña o salir (ADR-0031).
   */
  readonly unsavedChanges = this.unsavedSignal.asReadonly();
  /**
   * Cambia cada vez que cambia la BD del usuario (al abrirla, al cargar un fichero, con cada
   * cambio): es cuando hay que volver a guardar la sesión de la pestaña (ADR-0031).
   */
  readonly localRevision = this.localRevisionSignal.asReadonly();
  readonly ready = computed(() => this.statusSignal() === 'lista');

  /** Abre la demo: una BD nueva en memoria con datos ficticios que nunca se guarda. */
  openDemo(): Promise<void> {
    return this.open('demo', (client) => client.call('openDemo', undefined, OPENING));
  }

  /**
   * Abre la BD del usuario: vacía salvo la plantilla de categorías. Vive en memoria; mientras la
   * pestaña está abierta se copia para sobrevivir a una recarga (ADR-0031).
   */
  async openLocal(): Promise<void> {
    await this.open('local', (client) => client.call('openNew', undefined, OPENING));
    this.localRevisionSignal.update((v) => v + 1);
  }

  /**
   * Retoma la BD del usuario de la copia de la sesión de la pestaña, tras una recarga
   * (ADR-0031): la primera de `names` que valga. `state` es lo que se sabía de ella.
   */
  async resume(
    names: readonly string[],
    state: { readonly userData: boolean; readonly unsaved: boolean },
  ): Promise<void> {
    await this.open('local', (client) =>
      client.call('openSession', { names }, { timeoutMs: FILE_TIMEOUT_MS }),
    );
    this.userDataSignal.set(state.userData);
    this.unsavedSignal.set(state.unsaved);
  }

  /** Guarda la BD del usuario en la copia `name` de la sesión de la pestaña (ADR-0031). */
  saveSession(name: string): Promise<void> {
    return this.call((c) => c.call('saveSession', { name }, { timeoutMs: FILE_TIMEOUT_MS })).then(
      () => undefined,
    );
  }

  /** Lo que hay ahora en la BD ya está en una copia descargada. */
  markSaved(): void {
    this.unsavedSignal.set(false);
  }

  /**
   * Sustituye la BD abierta (también la demo) por la de un fichero `.db` (T2.11), que pasa a
   * ser la del usuario. Si el fichero no vale rechaza con un `BackupError` (ver
   * `backupErrorCode`) y los datos que hubiera siguen como estaban.
   */
  async restore(bytes: Uint8Array): Promise<RestoredDatabase> {
    // El worker valida el fichero en una BD aparte; hace falta tener uno en marcha.
    if (!this.ready()) await this.openLocal();
    const restored = await this.call((c) =>
      c.call('openFile', { bytes }, { timeoutMs: FILE_TIMEOUT_MS }),
    );
    this.modeSignal.set('local');
    this.userDataSignal.set(true);
    // Lo abierto es el fichero tal cual: no hay nada que no esté ya en él.
    this.unsavedSignal.set(false);
    this.versionSignal.update((v) => v + 1);
    this.localRevisionSignal.update((v) => v + 1);
    return restored;
  }

  /**
   * Nombra las categorías en `language` (un código de la interfaz) en todas las consultas
   * (ADR-0028). Si hay una BD abierta, las consultas se repiten; si no, se aplica al abrirla.
   */
  async useCategoryLanguage(language: string): Promise<void> {
    if (language === this.categoryLanguage) return;
    this.categoryLanguage = language;
    if (!this.connection || !this.ready()) return;
    await this.connection.client.call('setCategoryLanguage', { language });
    // No cambian los datos, solo cómo se leen: no cuenta como un cambio del usuario.
    this.versionSignal.update((v) => v + 1);
  }

  /** El contenido de la BD abierta como fichero `.db` (T2.12). */
  exportFile(): Promise<Uint8Array<ArrayBuffer>> {
    return this.call((c) => c.call('exportFile', undefined, { timeoutMs: FILE_TIMEOUT_MS }));
  }

  /** Abre un worker nuevo con la BD que cree `start`, salvo que ya esté abierta en `mode`. */
  private open(mode: DbMode, start: (client: RpcClient<DbApi>) => Promise<unknown>): Promise<void> {
    if (this.opening) {
      // Si se está abriendo en otro modo, se espera a que termine y se abre el pedido.
      return this.openingMode === mode
        ? this.opening
        : this.opening.then(() => this.open(mode, start));
    }
    if (this.modeSignal() === mode && this.ready()) return Promise.resolve();

    this.close();
    this.statusSignal.set('abriendo');
    const worker = this.createWorker();
    const client = new RpcClient<DbApi>(worker);
    this.connection = { worker, client };
    this.openingMode = mode;

    this.opening = start(client)
      // Cada apertura es un worker nuevo: hay que decirle en qué idioma nombrar las categorías.
      .then(() => client.call('setCategoryLanguage', { language: this.categoryLanguage }))
      .then(() => {
        this.modeSignal.set(mode);
        this.statusSignal.set('lista');
        this.versionSignal.update((v) => v + 1);
      })
      .catch((error: unknown) => {
        this.close();
        this.statusSignal.set('error');
        throw error;
      })
      .finally(() => {
        this.opening = undefined;
      });
    return this.opening;
  }

  close(): void {
    const connection = this.connection;
    this.connection = undefined;
    if (connection) {
      connection.client.dispose();
      connection.worker.terminate();
      this.versionSignal.update((v) => v + 1);
    }
    this.modeSignal.set(null);
    this.userDataSignal.set(false);
    this.unsavedSignal.set(false);
    this.statusSignal.set('cerrada');
  }

  /*
   * Los informes y los movimientos son siempre de una cuenta, `accountId` (ADR-0035).
   */

  /** Los meses con movimientos de la cuenta, en orden. */
  periods(accountId: number, signal?: AbortSignal): Promise<readonly string[]> {
    return this.call((c) => c.call('periods', { accountId }, { signal }));
  }

  monthReport(period: string, accountId: number, signal?: AbortSignal): Promise<MonthReport> {
    return this.call((c) => c.call('monthReport', { period, accountId }, { signal }));
  }

  yearReport(year: number, accountId: number, signal?: AbortSignal): Promise<YearReport> {
    return this.call((c) => c.call('yearReport', { year, accountId }, { signal }));
  }

  transactions(
    period: string,
    accountId: number,
    signal?: AbortSignal,
  ): Promise<readonly TransactionRow[]> {
    return this.call((c) => c.call('transactions', { period, accountId }, { signal }));
  }

  /** Las suscripciones y recibos de la cuenta, con sus cobros (ADR-0040). */
  fixedPayments(accountId: number, signal?: AbortSignal): Promise<readonly FixedPaymentRow[]> {
    return this.call((c) => c.call('fixedPayments', { accountId }, { signal }));
  }

  /** Las financiaciones de la cuenta, con las cuotas guardadas (ADR-0040). */
  loans(accountId: number, signal?: AbortSignal): Promise<readonly LoanRow[]> {
    return this.call((c) => c.call('loans', { accountId }, { signal }));
  }

  /** Añade o descarta una serie sugerida y avisa de que hay datos nuevos. */
  async resolveSuggestion(answer: SuggestionAnswer): Promise<void> {
    await this.call((c) => c.call('resolveSuggestion', answer));
    this.dataChanged();
  }

  /** Las personas con las que se puede compartir una financiación. */
  people(): Promise<readonly Person[]> {
    return this.call((c) => c.call('people', undefined));
  }

  /** Una financiación tal como se edita (ADR-0041). */
  loanDetail(id: number): Promise<LoanDetail> {
    return this.call((c) => c.call('loanDetail', { id }));
  }

  /** Da de alta o guarda una financiación y avisa de que hay datos nuevos si se guardó. */
  async saveLoan(input: LoanSave): Promise<LoanSaveResult> {
    const result = await this.call((c) => c.call('saveLoan', input));
    if (result.ok) this.dataChanged();
    return result;
  }

  /** Termina antes una financiación o la vuelve a activar. */
  async setLoanStatus(id: number, status: LoanStatus): Promise<void> {
    await this.call((c) => c.call('setLoanStatus', { id, status }));
    this.dataChanged();
  }

  /** Borra una financiación; sus movimientos se quedan. */
  async deleteLoan(id: number): Promise<void> {
    await this.call((c) => c.call('deleteLoan', { id }));
    this.dataChanged();
  }

  /** Los cargos que pueden pagar una cuota (búsqueda a mano). */
  paymentCandidates(
    search: CandidateSearch,
    signal?: AbortSignal,
  ): Promise<readonly PaymentCandidate[]> {
    return this.call((c) => c.call('paymentCandidates', search, { signal }));
  }

  /** El movimiento que parece pagar cada cuota vencida. */
  proposeInstallmentLinks(request: MatchRequest): Promise<readonly InstallmentMatch[]> {
    return this.call((c) => c.call('proposeInstallmentLinks', request));
  }

  /** Todos los movimientos de la cuenta, del más reciente al más antiguo. */
  allTransactions(accountId: number, signal?: AbortSignal): Promise<readonly TransactionRow[]> {
    return this.call((c) =>
      c.call('allTransactions', { accountId }, { signal, timeoutMs: OPEN_TIMEOUT_MS }),
    );
  }

  /** Los movimientos de la cuenta que forman un total del resumen del mes (ids, en orden). */
  summaryTransactionIds(
    origin: SummaryOrigin,
    accountId: number,
    signal?: AbortSignal,
  ): Promise<readonly number[]> {
    return this.call((c) => c.call('summaryTransactionIds', { ...origin, accountId }, { signal }));
  }

  /** Guarda lo que el usuario cambia de un movimiento y avisa de que hay datos nuevos. */
  async updateTransaction(edit: TransactionEdit): Promise<void> {
    await this.call((c) => c.call('updateTransaction', edit));
    this.dataChanged();
  }

  /** Añade un movimiento a mano y avisa de que hay datos nuevos (ADR-0045). */
  async createTransaction(movement: NewTransaction): Promise<number> {
    const id = await this.call((c) => c.call('createTransaction', movement));
    this.dataChanged();
    return id;
  }

  /** Borra un movimiento y avisa de que hay datos nuevos. */
  async deleteTransaction(id: number): Promise<void> {
    await this.call((c) => c.call('deleteTransaction', { id }));
    this.dataChanged();
  }

  /** Guarda los submovimientos de un movimiento y avisa de que hay datos nuevos. */
  async saveSplits(splits: TransactionSplits): Promise<void> {
    await this.call((c) => c.call('saveSplits', splits));
    this.dataChanged();
  }

  /** Los ingresos que devuelven un gasto o pueden devolverlo. */
  expenseRefundOptions(expenseId: number, signal?: AbortSignal): Promise<ExpenseRefundOptions> {
    return this.call((c) => c.call('expenseRefundOptions', { expenseId }, { signal }));
  }

  /** Guarda las devoluciones de un gasto y avisa de que hay datos nuevos. */
  async saveRefunds(refunds: ExpenseRefunds): Promise<void> {
    await this.call((c) => c.call('saveRefunds', refunds));
    this.dataChanged();
  }

  categoryOptions(signal?: AbortSignal): Promise<readonly CategoryOption[]> {
    return this.call((c) => c.call('categoryOptions', undefined, { signal }));
  }

  categoryTree(signal?: AbortSignal): Promise<readonly CategoryGroup[]> {
    return this.call((c) => c.call('categoryTree', undefined, { signal }));
  }

  /** Da de alta una categoría o subcategoría y avisa a las consultas de que hay datos nuevos. */
  async createCategory(category: NewCategory): Promise<number> {
    const id = await this.call((c) => c.call('createCategory', category));
    this.dataChanged();
    return id;
  }

  async updateCategory(update: CategoryUpdate): Promise<void> {
    await this.call((c) => c.call('updateCategory', update));
    this.dataChanged();
  }

  /**
   * Elimina una categoría (y sus subcategorías). Sus movimientos quedan sin categoría;
   * devuelve cuántos.
   */
  async deleteCategory(id: number): Promise<number> {
    const freed = await this.call((c) => c.call('deleteCategory', { id }));
    this.dataChanged();
    return freed;
  }

  /** Cambia el orden de las principales, o de las subcategorías de una, en todas las vistas. */
  async reorderCategories(order: CategoryOrder): Promise<void> {
    await this.call((c) => c.call('reorderCategories', order));
    this.dataChanged();
  }

  /** Las reglas de clasificación, en el orden en que se aplican. */
  rules(signal?: AbortSignal): Promise<readonly RuleRow[]> {
    return this.call((c) => c.call('rules', undefined, { signal }));
  }

  async createRule(rule: NewRule): Promise<number> {
    const id = await this.call((c) => c.call('createRule', rule));
    this.dataChanged();
    return id;
  }

  async updateRule(update: RuleUpdate): Promise<void> {
    await this.call((c) => c.call('updateRule', update));
    this.dataChanged();
  }

  /** Elimina la regla; los movimientos que clasificó conservan su categoría. */
  async deleteRule(id: number): Promise<void> {
    await this.call((c) => c.call('deleteRule', { id }));
    this.dataChanged();
  }

  /** Los movimientos que cambiarían de categoría al aplicar las reglas; no toca nada. */
  previewRules(signal?: AbortSignal): Promise<readonly RuleChange[]> {
    return this.call((c) =>
      c.call('previewRules', undefined, { signal, timeoutMs: OPEN_TIMEOUT_MS }),
    );
  }

  /** Aplica las reglas a los movimientos existentes y devuelve cuántos han cambiado. */
  async applyRules(): Promise<number> {
    const changed = await this.call((c) =>
      c.call('applyRules', undefined, { timeoutMs: OPEN_TIMEOUT_MS }),
    );
    if (changed > 0) this.dataChanged();
    return changed;
  }

  /** Las cuentas por nombre, con cuántos movimientos tiene cada una. */
  accounts(signal?: AbortSignal): Promise<readonly AccountRow[]> {
    return this.call((c) => c.call('accounts', undefined, { signal }));
  }

  async createAccount(account: NewAccount): Promise<number> {
    const id = await this.call((c) => c.call('createAccount', account));
    this.dataChanged();
    return id;
  }

  /** Renombra la cuenta; el nombre nuevo se ve en todos sus movimientos. */
  async updateAccount(update: AccountUpdate): Promise<void> {
    await this.call((c) => c.call('updateAccount', update));
    this.dataChanged();
  }

  /** Elimina una cuenta sin movimientos ni extractos. */
  async deleteAccount(id: number): Promise<void> {
    await this.call((c) => c.call('deleteAccount', { id }));
    this.dataChanged();
  }

  /** Las reglas de concepto, en el orden en que se aplican. */
  conceptRules(signal?: AbortSignal): Promise<readonly ConceptRuleRow[]> {
    return this.call((c) => c.call('conceptRules', undefined, { signal }));
  }

  async createConceptRule(rule: NewConceptRule): Promise<number> {
    const id = await this.call((c) => c.call('createConceptRule', rule));
    this.dataChanged();
    return id;
  }

  async updateConceptRule(update: ConceptRuleUpdate): Promise<void> {
    await this.call((c) => c.call('updateConceptRule', update));
    this.dataChanged();
  }

  /** Elimina la regla; los conceptos que cambió siguen así hasta volver a aplicar las reglas. */
  async deleteConceptRule(id: number): Promise<void> {
    await this.call((c) => c.call('deleteConceptRule', { id }));
    this.dataChanged();
  }

  /** Los conceptos que cambiarían al aplicar las reglas de concepto; no toca nada. */
  previewConceptRules(signal?: AbortSignal): Promise<readonly ConceptChange[]> {
    return this.call((c) =>
      c.call('previewConceptRules', undefined, { signal, timeoutMs: OPEN_TIMEOUT_MS }),
    );
  }

  /** Aplica las reglas de concepto a los movimientos existentes y devuelve cuántos han cambiado. */
  async applyConceptRules(): Promise<number> {
    const changed = await this.call((c) =>
      c.call('applyConceptRules', undefined, { timeoutMs: OPEN_TIMEOUT_MS }),
    );
    if (changed > 0) this.dataChanged();
    return changed;
  }

  /** El concepto que dejan las reglas de concepto en cada texto de un extracto, en orden. */
  rewriteDescriptions(texts: readonly string[], signal?: AbortSignal): Promise<readonly string[]> {
    return this.call((c) =>
      c.call('rewriteDescriptions', { texts }, { signal, timeoutMs: OPEN_TIMEOUT_MS }),
    );
  }

  existingHashes(hashes: readonly string[], signal?: AbortSignal): Promise<readonly string[]> {
    return this.call((c) => c.call('existingHashes', { hashes }, { signal }));
  }

  /** Los movimientos añadidos a mano en una cuenta (ADR-0046). */
  manualMovements(accountId: number): Promise<readonly ManualMovement[]> {
    return this.call((c) => c.call('manualMovements', { accountId }));
  }

  /** La categoría que se propone para cada movimiento de un extracto, en el mismo orden. */
  suggestCategories(
    request: SuggestionRequest,
    signal?: AbortSignal,
  ): Promise<readonly (CategorySuggestion | null)[]> {
    return this.call((c) =>
      c.call('suggestCategories', request, { signal, timeoutMs: OPEN_TIMEOUT_MS }),
    );
  }

  /** Guarda un lote de importación revisado y avisa a las consultas de que hay datos nuevos. */
  async commitImport(batch: ImportBatchInput): Promise<ImportBatchResult> {
    const result = await this.call((c) =>
      c.call('commitImport', batch, { timeoutMs: OPEN_TIMEOUT_MS }),
    );
    if (result.inserted > 0) this.dataChanged();
    return result;
  }

  /** Las importaciones de una cuenta, la más reciente primero (ADR-0045). */
  imports(accountId: number, signal?: AbortSignal): Promise<readonly ImportRecord[]> {
    return this.call((c) => c.call('imports', { accountId }, { signal }));
  }

  importUndoPreview(batchId: number): Promise<ImportUndoPreview> {
    return this.call((c) => c.call('importUndoPreview', { batchId }));
  }

  /** Deshace una importación, avisa de que hay datos nuevos y devuelve cuántos ha borrado. */
  async undoImport(batchId: number): Promise<number> {
    const deleted = await this.call((c) =>
      c.call('undoImport', { batchId }, { timeoutMs: OPEN_TIMEOUT_MS }),
    );
    this.dataChanged();
    return deleted;
  }

  /** La categoría que se eligió para cada bloque del libro de gastos (ADR-0037). */
  ledgerCategories(): Promise<Readonly<Record<string, number>>> {
    return this.call((c) => c.call('ledgerCategories', undefined));
  }

  /** Recuerda la categoría de los bloques del libro para la próxima importación. */
  async saveLedgerCategories(categories: Readonly<Record<string, number | null>>): Promise<void> {
    await this.call((c) => c.call('saveLedgerCategories', { categories }));
    this.dataChanged();
  }

  /** Avisa a las consultas de que hay datos nuevos y anota que la BD ya tiene algo del usuario. */
  private dataChanged(): void {
    this.versionSignal.update((v) => v + 1);
    if (this.modeSignal() !== 'local') return;
    this.userDataSignal.set(true);
    this.unsavedSignal.set(true);
    this.localRevisionSignal.update((v) => v + 1);
  }

  private call<T>(fn: (client: RpcClient<DbApi>) => Promise<T>): Promise<T> {
    if (!this.connection || !this.ready()) {
      return Promise.reject(new Error('No hay ninguna base de datos abierta.'));
    }
    return fn(this.connection.client);
  }
}
