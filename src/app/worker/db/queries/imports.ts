import { isIsoDate } from '@domain/dates/period';
import type { DescriptionSource } from '@domain/rules/concept-rule';
import type { CategorySource } from '@domain/suggestions/category-suggestion';
import type {
  CategoryOption,
  ImportBatchInput,
  ImportBatchResult,
  ImportRowInput,
} from '@domain/imports/import-batch';
import { AccountError } from '@domain/accounts/account';
import type { ImportRecord, ImportUndoPreview } from '@domain/imports/import-record';
import type { ManualMovement } from '@domain/imports/lookalike';
import type { SqlDb } from '../sql-db';
import { LOCALIZED_CATEGORIES, type CategoryLanguage } from './category-names';

const MAX_ROWS = 20_000;
const CATEGORY_SOURCES: readonly CategorySource[] = ['manual', 'regla', 'sugerencia', 'ninguna'];
const DESCRIPTION_SOURCES: readonly DescriptionSource[] = ['banco', 'regla', 'manual'];
const HASH = /^[0-9a-f]{64}$/;
/** Por debajo del límite de variables de SQLite. */
const CHUNK = 500;

/**
 * Categorías asignables a un movimiento: las subcategorías, con su categoría principal
 * delante (`Variables › Hogar`), en `language` (ADR-0028). Las principales solo agrupan
 * (ADR-0009).
 */
export function categoryOptions(db: SqlDb, language: CategoryLanguage = null): CategoryOption[] {
  return db
    .rows(
      `WITH ${LOCALIZED_CATEGORIES}
       SELECT c.id, p.name || ' › ' || c.name AS label
       FROM localized_categories c
       JOIN localized_categories p ON p.id = c.parent_id
       WHERE c.archived = 0
       ORDER BY p.sort_order, p.name, c.sort_order, c.name`,
      [language],
    )
    .map((row) => ({ id: Number(row['id']), label: String(row['label']) }));
}

/** De las huellas indicadas, las que ya tienen un movimiento guardado. */
export function existingDedupeHashes(db: SqlDb, hashes: readonly string[]): string[] {
  const found: string[] = [];
  for (let i = 0; i < hashes.length; i += CHUNK) {
    const chunk = hashes.slice(i, i + CHUNK);
    const marks = chunk.map(() => '?').join(', ');
    found.push(
      ...db
        .rows(`SELECT dedupe_hash FROM transactions WHERE dedupe_hash IN (${marks})`, chunk)
        .map((row) => String(row['dedupe_hash'])),
    );
  }
  return found;
}

/** Los movimientos añadidos a mano en una cuenta, para avisar de los parecidos (ADR-0046). */
export function manualMovements(db: SqlDb, accountId: number): ManualMovement[] {
  return db
    .rows(
      `SELECT id, op_date, amount_cents, description FROM transactions
       WHERE account_id = ? AND origin = 'manual'
       ORDER BY op_date, id`,
      [accountId],
    )
    .map((row) => ({
      id: Number(row['id']),
      date: String(row['op_date']),
      amountCents: Number(row['amount_cents']),
      description: String(row['description']),
    }));
}

/**
 * Guarda un lote revisado (T6.5) en una única transacción, en la cuenta que eligió el usuario
 * (ADR-0035): registra el lote y añade los movimientos nuevos. Los que ya estaban guardados se
 * cuentan como duplicados y no se tocan. Si la cuenta aún no sabía el final de su IBAN o su saldo
 * inicial, los toma del extracto.
 */
export function commitImport(db: SqlDb, batch: ImportBatchInput): ImportBatchResult {
  return db.transaction(() => {
    const account = requireImportAccount(db, batch.accountId);
    const known = new Set(
      existingDedupeHashes(
        db,
        batch.rows.map((row) => row.dedupeHash),
      ),
    );
    const rows = batch.rows.filter((row) => !known.has(row.dedupeHash));
    const duplicates = batch.duplicateCount + known.size;
    if (rows.length === 0) {
      return { inserted: 0, duplicates, accountName: account.name, periods: [] };
    }
    completeAccount(db, account.id, batch, rows);

    db.run(
      `INSERT INTO import_batches (account_id, bank_profile, file_name, file_sha256, date_from,
         date_to, rows_total, rows_new, rows_duplicate, rows_error)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        account.id,
        batch.profileId,
        batch.fileName,
        batch.fileSha256,
        batch.dateFrom,
        batch.dateTo,
        rows.length + duplicates + batch.errorCount,
        rows.length,
        duplicates,
        batch.errorCount,
      ],
    );
    const batchId = db.lastInsertId();

    /** Id del movimiento guardado de cada posición del lote; los duplicados no tienen. */
    const saved = new Map<number, number>();
    batch.rows.forEach((row, position) => {
      if (known.has(row.dedupeHash)) return;
      db.run(
        `INSERT INTO transactions (account_id, op_date, value_date, booked_date, amount_cents,
           balance_after_cents, description, original_description, description_source, note,
           bank_reference, category_id, category_source, rule_id, origin, import_batch_id,
           dedupe_hash)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT id FROM rules WHERE id = ?),
           'importado', ?, ?)`,
        [
          account.id,
          row.opDate,
          row.valueDate,
          row.bookedDate,
          row.amountCents,
          row.balanceAfterCents,
          row.description,
          row.originalDescription,
          row.descriptionSource,
          row.note,
          row.bankReference,
          row.categoryId,
          row.categorySource,
          // Si la regla se ha borrado durante la revisión, la categoría se queda sin ella.
          row.ruleId,
          batchId,
          row.dedupeHash,
        ],
      );
      saved.set(position, db.lastInsertId());
    });
    linkRefunds(db, batch.rows, saved);

    const periods = db
      .rows('SELECT DISTINCT period FROM transactions WHERE import_batch_id = ? ORDER BY period', [
        batchId,
      ])
      .map((row) => String(row['period']));
    return { inserted: rows.length, duplicates, accountName: account.name, periods };
  });
}

/**
 * Vincula cada devolución del lote con su gasto (ADR-0021, ADR-0037) si los dos se han guardado
 * ahora. Se devuelve lo que cabe: nunca más que el ingreso ni más de lo que queda del gasto.
 */
function linkRefunds(
  db: SqlDb,
  rows: readonly ImportRowInput[],
  saved: ReadonlyMap<number, number>,
): void {
  const left = new Map<number, number>();
  rows.forEach((row, position) => {
    if (row.refundOf === null) return;
    const refundId = saved.get(position);
    const expense = rows[row.refundOf];
    const expenseId = saved.get(row.refundOf);
    if (refundId === undefined || expense === undefined || expenseId === undefined) return;
    const available = left.get(row.refundOf) ?? -expense.amountCents;
    const amount = Math.min(row.amountCents, available);
    if (amount <= 0) return;
    left.set(row.refundOf, available - amount);
    db.run(
      `INSERT INTO reimbursements (expense_tx_id, reimbursement_tx_id, amount_cents)
       VALUES (?, ?, ?)`,
      [expenseId, refundId, amount],
    );
  });
}

/** Las importaciones de una cuenta, la más reciente primero (ADR-0045). */
export function listImports(db: SqlDb, accountId: number): ImportRecord[] {
  return db
    .rows(
      `SELECT b.id, b.file_name, b.imported_at, b.date_from, b.date_to, b.rows_new, b.status,
              (SELECT count(*) FROM transactions t WHERE t.import_batch_id = b.id) AS remaining
       FROM import_batches b
       WHERE b.account_id = ?
       ORDER BY b.imported_at DESC, b.id DESC`,
      [accountId],
    )
    .map((row) => ({
      id: Number(row['id']),
      fileName: String(row['file_name']),
      importedAt: String(row['imported_at']),
      dateFrom: String(row['date_from']),
      dateTo: String(row['date_to']),
      saved: Number(row['rows_new']),
      remaining: Number(row['remaining']),
      undone: row['status'] === 'revertido',
    }));
}

/** Lo que se borrará y lo que se verá afectado al deshacer una importación. */
export function importUndoPreview(db: SqlDb, batchId: number): ImportUndoPreview {
  requireConfirmedBatch(db, batchId);
  const [row] = db.rows(
    `WITH batch AS (SELECT id, created_at, updated_at FROM transactions WHERE import_batch_id = ?),
     pairs (a, b) AS (
       SELECT coalesce(r.expense_tx_id, s.transaction_id), r.reimbursement_tx_id
       FROM reimbursements r LEFT JOIN transaction_splits s ON s.id = r.expense_split_id
       WHERE r.category_id IS NULL
       UNION ALL
       SELECT outgoing_tx_id, incoming_tx_id FROM transfers
     )
     SELECT (SELECT count(*) FROM batch) AS movements,
            (SELECT count(*) FROM batch
             WHERE updated_at <> created_at
                OR id IN (SELECT transaction_id FROM transaction_splits)) AS edited,
            (SELECT count(*) FROM batch
             WHERE id IN (SELECT a FROM pairs WHERE b NOT IN (SELECT id FROM batch))
                OR id IN (SELECT b FROM pairs WHERE a NOT IN (SELECT id FROM batch))) AS linked,
            (SELECT count(*) FROM loan_installments
             WHERE transaction_id IN (SELECT id FROM batch)) AS installments`,
    [batchId],
  );
  return {
    movements: Number(row?.['movements']),
    edited: Number(row?.['edited']),
    linked: Number(row?.['linked']),
    installments: Number(row?.['installments']),
  };
}

/**
 * Deshace una importación (ADR-0045): borra los movimientos que siguen guardados de ella, entero
 * o nada, y la deja marcada como deshecha. Devuelve cuántos ha borrado. Si a la cuenta no le
 * queda ninguna otra, olvida lo que tomó de los extractos (final del IBAN y saldo inicial): el
 * próximo se los vuelve a dar.
 */
export function undoImport(db: SqlDb, batchId: number): number {
  return db.transaction(() => {
    const accountId = requireConfirmedBatch(db, batchId);
    const deleted = Number(
      db.value('SELECT count(*) FROM transactions WHERE import_batch_id = ?', [batchId]),
    );
    db.run('DELETE FROM transactions WHERE import_batch_id = ?', [batchId]);
    db.run(`UPDATE import_batches SET status = 'revertido' WHERE id = ?`, [batchId]);
    db.run(
      `UPDATE accounts SET iban_last4 = NULL, opening_balance_cents = 0, opening_date = NULL
       WHERE id = ?1 AND NOT EXISTS (SELECT 1 FROM import_batches
                                     WHERE account_id = ?1 AND status = 'confirmado')`,
      [accountId],
    );
    return deleted;
  });
}

/** La cuenta de una importación que existe y no se ha deshecho ya. */
function requireConfirmedBatch(db: SqlDb, id: number): number {
  const accountId = db.value(
    `SELECT account_id FROM import_batches WHERE id = ? AND status = 'confirmado'`,
    [id],
  );
  if (accountId === undefined) throw invalid('batchId');
  return Number(accountId);
}

export function batchIdParam(params: unknown): number {
  const id = record(params)['batchId'];
  if (!isId(id)) throw invalid('batchId');
  return id as number;
}

interface Account {
  readonly id: number;
  readonly name: string;
}

/** La cuenta elegida para el extracto; si se ha eliminado mientras se revisaba, falla. */
function requireImportAccount(db: SqlDb, id: number): Account {
  const [row] = db.rows('SELECT id, name FROM accounts WHERE id = ?', [id]);
  if (!row) throw new AccountError('cuenta-inexistente');
  return { id: Number(row['id']), name: String(row['name']) };
}

/**
 * Lo que la cuenta todavía no sabía y da el extracto: el final del IBAN y, en su primera
 * importación, el saldo anterior al extracto y su fecha. Lo que ya tenía no se cambia.
 */
function completeAccount(
  db: SqlDb,
  accountId: number,
  batch: ImportBatchInput,
  rows: readonly ImportRowInput[],
): void {
  const openingDate = rows.map((row) => row.opDate).sort()[0] ?? batch.dateFrom;
  db.run(
    `UPDATE accounts SET iban_last4 = coalesce(iban_last4, ?),
       opening_balance_cents = CASE WHEN opening_date IS NULL THEN ? ELSE opening_balance_cents END,
       opening_date = coalesce(opening_date, ?)
     WHERE id = ?`,
    [batch.ibanLast4, batch.openingBalanceCents ?? 0, openingDate, accountId],
  );
}

/** Los parámetros llegan de otro hilo: se comprueba su forma antes de tocar la BD. */
export function importBatchParam(params: unknown): ImportBatchInput {
  const batch = record(params);
  const rows = batch['rows'];
  if (!Array.isArray(rows) || rows.length > MAX_ROWS) throw invalid('rows');
  const accountId = batch['accountId'];
  if (!isId(accountId)) throw invalid('accountId');
  return {
    accountId: accountId as number,
    profileId: text(batch, 'profileId', 40),
    institution: text(batch, 'institution', 80),
    ibanLast4: nullable(batch, 'ibanLast4', (v) => typeof v === 'string' && /^\d{4}$/.test(v)),
    fileName: text(batch, 'fileName', 255),
    fileSha256: hash(batch, 'fileSha256'),
    dateFrom: date(batch, 'dateFrom'),
    dateTo: date(batch, 'dateTo'),
    openingBalanceCents: nullable(batch, 'openingBalanceCents', Number.isSafeInteger),
    rows: refundsChecked(rows.map(rowParam)),
    duplicateCount: count(batch, 'duplicateCount'),
    errorCount: count(batch, 'errorCount'),
  };
}

/** Cada devolución apunta a un gasto del lote que no es ella misma. */
function refundsChecked(rows: ImportRowInput[]): ImportRowInput[] {
  for (const [position, row] of rows.entries()) {
    if (row.refundOf === null) continue;
    const expense = rows[row.refundOf];
    if (row.refundOf === position || !expense || expense.amountCents >= 0 || row.amountCents <= 0) {
      throw invalid('refundOf');
    }
  }
  return rows;
}

export function hashesParam(params: unknown): string[] {
  const hashes = record(params)['hashes'];
  if (!Array.isArray(hashes) || hashes.length > MAX_ROWS) throw invalid('hashes');
  return hashes.map((value: unknown) => {
    if (typeof value !== 'string' || !HASH.test(value)) throw invalid('hashes');
    return value;
  });
}

function rowParam(value: unknown): ImportRowInput {
  const row = record(value);
  const amountCents = row['amountCents'];
  if (!Number.isSafeInteger(amountCents) || amountCents === 0) throw invalid('amountCents');
  const categoryId = nullable<number>(row, 'categoryId', isId);
  const categorySource = CATEGORY_SOURCES.find((source) => source === row['categorySource']);
  if (!categorySource || (categorySource === 'ninguna') !== (categoryId === null)) {
    throw invalid('categorySource');
  }
  const ruleId = nullable<number>(row, 'ruleId', isId);
  if (ruleId !== null && categorySource !== 'regla') throw invalid('ruleId');
  const description = text(row, 'description', 500);
  const originalDescription = text(row, 'originalDescription', 500);
  const descriptionSource = DESCRIPTION_SOURCES.find(
    (source) => source === row['descriptionSource'],
  );
  if (
    !descriptionSource ||
    (descriptionSource === 'banco') !== (description === originalDescription)
  ) {
    throw invalid('descriptionSource');
  }
  return {
    opDate: date(row, 'opDate'),
    valueDate: nullable(row, 'valueDate', isIsoDate),
    amountCents: amountCents as number,
    balanceAfterCents: nullable(row, 'balanceAfterCents', Number.isSafeInteger),
    description,
    originalDescription,
    descriptionSource,
    note: nullable(row, 'note', (v) => typeof v === 'string' && v.length > 0 && v.length <= 500),
    bankReference: nullable(row, 'bankReference', (v) => typeof v === 'string' && v.length <= 100),
    categoryId,
    categorySource,
    ruleId,
    dedupeHash: hash(row, 'dedupeHash'),
    bookedDate: nullable(row, 'bookedDate', isIsoDate),
    refundOf: nullable(
      row,
      'refundOf',
      (v) => Number.isSafeInteger(v) && Number(v) >= 0 && Number(v) < MAX_ROWS,
    ),
  };
}

type Fields = Readonly<Record<string, unknown>>;

const invalid = (field: string) => new RangeError(`Lote de importación no válido (${field}).`);

const isId = (value: unknown) => Number.isSafeInteger(value) && Number(value) > 0;

export function record(value: unknown): Fields {
  if (typeof value !== 'object' || value === null) throw invalid('forma');
  return value as Fields;
}

export function text(fields: Fields, key: string, max: number): string {
  const value = fields[key];
  if (typeof value !== 'string' || value.trim() === '' || value.length > max) throw invalid(key);
  return value;
}

function hash(fields: Fields, key: string): string {
  const value = fields[key];
  if (typeof value !== 'string' || !HASH.test(value)) throw invalid(key);
  return value;
}

function date(fields: Fields, key: string): string {
  const value = fields[key];
  if (!isIsoDate(value)) throw invalid(key);
  return value;
}

function count(fields: Fields, key: string): number {
  const value = fields[key];
  if (!Number.isSafeInteger(value) || (value as number) < 0) throw invalid(key);
  return value as number;
}

export function nullable<T>(
  fields: Fields,
  key: string,
  isValid: (value: unknown) => boolean,
): T | null {
  const value = fields[key] ?? null;
  if (value !== null && !isValid(value)) throw invalid(key);
  return value as T | null;
}
