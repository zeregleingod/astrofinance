import type { Database, Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import { isPeriod } from '@domain/dates/period';
import { isSummaryTotal, type SummaryTotal } from '@domain/reports/summary-origin';
import type { RpcHandlers } from '../rpc/protocol';
import { exportDatabase, openDatabaseFile } from './backup';
import type { DbApi } from './db-api';
import { migrate } from './migrate';
import { MIGRATIONS } from './migrations';
import {
  expenseIdParam,
  expenseRefundOptions,
  expenseRefundsParam,
  saveRefunds,
} from './queries/refunds';
import {
  fixedPayments,
  loans,
  resolveSuggestion,
  suggestionAnswerParam,
} from './queries/fixed-payments';
import {
  candidateSearchParam,
  deleteLoan,
  loanDetail,
  loanIdParam,
  loanSaveParam,
  loanStatusParam,
  matchRequestParam,
  paymentCandidates,
  people,
  proposeInstallmentLinks,
  saveLoan,
  setLoanStatus,
} from './queries/loans';
import { saveSplits, transactionSplitsParam } from './queries/splits';
import {
  createTransaction,
  deleteTransaction,
  newTransactionParam,
  transactionEditParam,
  transactionIdParam,
  updateTransaction,
} from './queries/transactions';
import {
  categoryIdParam,
  categoryOrderParam,
  categoryUpdateParam,
  categoryTree,
  createCategory,
  deleteCategory,
  newCategoryParam,
  reorderCategories,
  updateCategory,
} from './queries/categories';
import {
  batchIdParam,
  categoryOptions,
  commitImport,
  existingDedupeHashes,
  hashesParam,
  importBatchParam,
  importUndoPreview,
  listImports,
  manualMovements,
  undoImport,
} from './queries/imports';
import { ledgerCategories, ledgerCategoriesParam, saveLedgerCategories } from './queries/ledger';
import {
  allTransactions,
  listPeriods,
  monthReport,
  monthTransactions,
  summaryTransactionIds,
  yearReport,
} from './queries/reports';
import {
  applyRules,
  createRule,
  deleteRule,
  listRules,
  newRuleParam,
  previewRules,
  ruleIdParam,
  ruleUpdateParam,
  updateRule,
} from './queries/rules';
import {
  applyConceptRules,
  conceptRuleIdParam,
  conceptRuleUpdateParam,
  createConceptRule,
  deleteConceptRule,
  listConceptRules,
  newConceptRuleParam,
  previewConceptRules,
  rewriteDescriptions,
  textsParam,
  updateConceptRule,
} from './queries/concept-rules';
import { suggestCategoriesFor, suggestionRequestParam } from './queries/suggestions';
import {
  accountIdParam,
  accountUpdateParam,
  createAccount,
  deleteAccount,
  listAccounts,
  newAccountParam,
  updateAccount,
} from './queries/accounts';
import type { CategoryLanguage } from './queries/category-names';
import { isLanguageCode } from '@domain/categories/category-tree';
import { isSessionFileName } from '@domain/session/tab-session';
import {
  categoryTemplateStatements,
  categoryTranslationStatements,
} from './seeds/category-template';
import { loadDemoData } from './seeds/demo-data';
import type { SessionFiles } from './session-files';
import { wrapDatabase, type SqlDb } from './sql-db';

/**
 * Implementación del contrato `DbApi`. SQLite se carga la primera vez que hace falta. Sin
 * `sessionFiles` (los tests, un navegador sin OPFS) la sesión de la pestaña no se guarda.
 */
export function createDbHandlers(
  loadSqlite: () => Promise<Sqlite3Static>,
  sessionFiles?: SessionFiles,
): RpcHandlers<DbApi> {
  let sqlite: Promise<Sqlite3Static> | undefined;
  let current: { raw: Database; db: SqlDb } | undefined;
  /** Idioma de los nombres de categoría; lo fija la interfaz (ADR-0028). */
  let language: CategoryLanguage = null;

  const close = (): undefined => {
    current?.raw.close();
    current = undefined;
    return undefined;
  };

  const requireCurrent = () => {
    if (!current) throw new Error('No hay ninguna base de datos abierta.');
    return current;
  };
  const requireDb = () => requireCurrent().db;
  const requireSessionFiles = () => {
    if (!sessionFiles) throw new Error('Este navegador no puede guardar la sesión.');
    return sessionFiles;
  };

  /** BD nueva en memoria, migrada y con los datos iniciales que cargue `seed`. */
  const open = async (seed: (db: SqlDb) => void): Promise<undefined> => {
    sqlite ??= loadSqlite();
    const sqlite3 = await sqlite;
    close();
    const raw = new sqlite3.oo1.DB(':memory:');
    const db = wrapDatabase(raw);
    db.run('PRAGMA foreign_keys = ON');
    migrate(db, MIGRATIONS);
    seed(db);
    current = { raw, db };
    return undefined;
  };

  return {
    openDemo: () => open(loadDemoData),
    openNew: () =>
      open((db) =>
        db.transaction(() => {
          for (const { sql, bind } of [
            ...categoryTemplateStatements(),
            ...categoryTranslationStatements(),
          ]) {
            db.run(sql, bind);
          }
        }),
      ),
    openFile: async (params) => {
      const bytes = bytesParam(params);
      sqlite ??= loadSqlite();
      // La BD abierta no se cierra hasta que la del fichero ha pasado todas las comprobaciones.
      const raw = openDatabaseFile(await sqlite, bytes);
      close();
      const db = wrapDatabase(raw);
      current = { raw, db };
      return { transactions: Number(db.value('SELECT count(*) FROM transactions')) };
    },
    exportFile: async () => exportDatabase(await (sqlite ??= loadSqlite()), requireCurrent().raw),
    saveSession: async (params) => {
      const name = sessionFileParam(params);
      const bytes = exportDatabase(await (sqlite ??= loadSqlite()), requireCurrent().raw);
      await requireSessionFiles().write(name, bytes);
      return undefined;
    },
    openSession: async (params) => {
      const names = sessionFilesParam(params);
      const sqlite3 = await (sqlite ??= loadSqlite());
      for (const name of names) {
        const bytes = await requireSessionFiles().read(name);
        if (!bytes) continue;
        let raw: Database;
        try {
          // Lo que hay en disco se comprueba como cualquier fichero: pudo quedar a medias.
          raw = openDatabaseFile(sqlite3, bytes);
        } catch {
          continue;
        }
        close();
        current = { raw, db: wrapDatabase(raw) };
        return undefined;
      }
      throw new Error('No hay ninguna copia de la sesión que se pueda abrir.');
    },
    close,
    setCategoryLanguage: (params) => {
      language = languageParam(params);
      return undefined;
    },
    periods: (params) => listPeriods(requireDb(), scopeParam(params)),
    monthReport: (params) =>
      monthReport(requireDb(), periodParam(params), language, scopeParam(params)),
    yearReport: (params) =>
      yearReport(requireDb(), yearParam(params), language, scopeParam(params)),
    transactions: (params) =>
      monthTransactions(requireDb(), periodParam(params), language, scopeParam(params)),
    allTransactions: (params) => allTransactions(requireDb(), language, scopeParam(params)),
    fixedPayments: (params) => fixedPayments(requireDb(), scopeParam(params)),
    loans: (params) => loans(requireDb(), scopeParam(params)),
    resolveSuggestion: (params) => resolveSuggestion(requireDb(), suggestionAnswerParam(params)),
    people: () => people(requireDb()),
    loanDetail: (params) => loanDetail(requireDb(), loanIdParam(params)),
    saveLoan: (params) => saveLoan(requireDb(), loanSaveParam(params)),
    setLoanStatus: (params) => setLoanStatus(requireDb(), loanStatusParam(params)),
    deleteLoan: (params) => deleteLoan(requireDb(), loanIdParam(params)),
    paymentCandidates: (params) => paymentCandidates(requireDb(), candidateSearchParam(params)),
    proposeInstallmentLinks: (params) =>
      proposeInstallmentLinks(requireDb(), matchRequestParam(params)),
    summaryTransactionIds: (params) =>
      summaryTransactionIds(
        requireDb(),
        periodParam(params),
        summaryTotalParam(params),
        scopeParam(params),
      ),
    updateTransaction: (params) => updateTransaction(requireDb(), transactionEditParam(params)),
    createTransaction: (params) => createTransaction(requireDb(), newTransactionParam(params)),
    deleteTransaction: (params) => deleteTransaction(requireDb(), transactionIdParam(params)),
    saveSplits: (params) => saveSplits(requireDb(), transactionSplitsParam(params)),
    expenseRefundOptions: (params) => expenseRefundOptions(requireDb(), expenseIdParam(params)),
    saveRefunds: (params) => saveRefunds(requireDb(), expenseRefundsParam(params)),
    categoryOptions: () => categoryOptions(requireDb(), language),
    categoryTree: () => categoryTree(requireDb(), language),
    createCategory: (params) => createCategory(requireDb(), newCategoryParam(params)),
    updateCategory: (params) => updateCategory(requireDb(), categoryUpdateParam(params)),
    deleteCategory: (params) => deleteCategory(requireDb(), categoryIdParam(params)),
    reorderCategories: (params) => reorderCategories(requireDb(), categoryOrderParam(params)),
    accounts: () => listAccounts(requireDb()),
    createAccount: (params) => createAccount(requireDb(), newAccountParam(params)),
    updateAccount: (params) => updateAccount(requireDb(), accountUpdateParam(params)),
    deleteAccount: (params) => deleteAccount(requireDb(), accountIdParam(params)),
    rules: () => listRules(requireDb(), language),
    createRule: (params) => createRule(requireDb(), newRuleParam(params)),
    updateRule: (params) => updateRule(requireDb(), ruleUpdateParam(params)),
    deleteRule: (params) => deleteRule(requireDb(), ruleIdParam(params)),
    previewRules: () => previewRules(requireDb(), language),
    applyRules: () => applyRules(requireDb()),
    conceptRules: () => listConceptRules(requireDb()),
    createConceptRule: (params) => createConceptRule(requireDb(), newConceptRuleParam(params)),
    updateConceptRule: (params) => updateConceptRule(requireDb(), conceptRuleUpdateParam(params)),
    deleteConceptRule: (params) => deleteConceptRule(requireDb(), conceptRuleIdParam(params)),
    previewConceptRules: () => previewConceptRules(requireDb()),
    applyConceptRules: () => applyConceptRules(requireDb()),
    rewriteDescriptions: (params) => rewriteDescriptions(requireDb(), textsParam(params)),
    existingHashes: (params) => existingDedupeHashes(requireDb(), hashesParam(params)),
    manualMovements: (params) => manualMovements(requireDb(), scopeParam(params)),
    suggestCategories: (params) =>
      suggestCategoriesFor(requireDb(), suggestionRequestParam(params)),
    commitImport: (params) => commitImport(requireDb(), importBatchParam(params)),
    imports: (params) => listImports(requireDb(), scopeParam(params)),
    importUndoPreview: (params) => importUndoPreview(requireDb(), batchIdParam(params)),
    undoImport: (params) => undoImport(requireDb(), batchIdParam(params)),
    ledgerCategories: () => ledgerCategories(requireDb()),
    saveLedgerCategories: (params) =>
      saveLedgerCategories(requireDb(), ledgerCategoriesParam(params)),
  };
}

function periodParam(params: unknown): string {
  const period: unknown =
    typeof params === 'object' && params !== null
      ? (params as { period?: unknown }).period
      : undefined;
  if (!isPeriod(period)) throw new RangeError('Periodo no válido (AAAA-MM).');
  return period;
}

/** La cuenta de la que se leen los informes y los movimientos (ADR-0035). */
function scopeParam(params: unknown): number {
  const id: unknown =
    typeof params === 'object' && params !== null
      ? (params as { accountId?: unknown }).accountId
      : undefined;
  if (!Number.isSafeInteger(id) || Number(id) <= 0) throw new RangeError('Cuenta no válida.');
  return Number(id);
}

function summaryTotalParam(params: unknown): SummaryTotal {
  const total: unknown =
    typeof params === 'object' && params !== null
      ? (params as { total?: unknown }).total
      : undefined;
  if (!isSummaryTotal(total)) throw new RangeError('Total del resumen no válido.');
  return total;
}

function yearParam(params: unknown): number {
  const year: unknown =
    typeof params === 'object' && params !== null ? (params as { year?: unknown }).year : undefined;
  if (typeof year !== 'number' || !Number.isInteger(year) || year < 1000 || year > 9999) {
    throw new RangeError('Año no válido (AAAA).');
  }
  return year;
}

function languageParam(params: unknown): CategoryLanguage {
  const value: unknown =
    typeof params === 'object' && params !== null
      ? (params as { language?: unknown }).language
      : undefined;
  if (value !== null && !isLanguageCode(value)) throw new RangeError('Idioma no válido.');
  return value;
}

function sessionFileParam(params: unknown): string {
  const name: unknown =
    typeof params === 'object' && params !== null ? (params as { name?: unknown }).name : undefined;
  if (!isSessionFileName(name)) throw new RangeError('Copia de sesión no válida.');
  return name;
}

function sessionFilesParam(params: unknown): readonly string[] {
  const names: unknown =
    typeof params === 'object' && params !== null
      ? (params as { names?: unknown }).names
      : undefined;
  if (!Array.isArray(names) || names.length > 2 || !names.every(isSessionFileName)) {
    throw new RangeError('Copias de sesión no válidas.');
  }
  return names;
}

function bytesParam(params: unknown): Uint8Array {
  const bytes: unknown =
    typeof params === 'object' && params !== null
      ? (params as { bytes?: unknown }).bytes
      : undefined;
  // `instanceof` no sirve si el array viene de otro contexto (otro hilo, un iframe).
  if (Object.prototype.toString.call(bytes) !== '[object Uint8Array]') {
    throw new RangeError('Fichero no válido.');
  }
  return bytes as Uint8Array;
}
