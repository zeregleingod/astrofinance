import { isIsoDate } from '@domain/dates/period';
import {
  normalizeTransactionEdit,
  transactionEditErrors,
  type TransactionEdit,
} from '@domain/transactions/transaction-edit';
import type { CategorySource } from '@domain/suggestions/category-suggestion';
import { newTransactionErrors, type NewTransaction } from '@domain/transactions/new-transaction';
import type { SqlDb } from '../sql-db';

/**
 * Guarda lo que el usuario ha cambiado de un movimiento (T5.2, ADR-0016): concepto, fecha
 * imputada, subcategoría y observaciones. Elegir categoría a mano la protege de las reglas
 * (`category_source = 'manual'`); si la categoría no cambia, conserva su origen. En los añadidos
 * a mano también cambian la fecha original y el importe (ADR-0045).
 */
export function updateTransaction(db: SqlDb, input: TransactionEdit): undefined {
  const edit = normalizeTransactionEdit(input);
  if (transactionEditErrors(edit).length > 0) throw invalid('campos');

  return db.transaction(() => {
    const [current] = db.rows(
      'SELECT op_date, category_id, amount_cents, origin FROM transactions WHERE id = ?',
      [edit.id],
    );
    if (!current) throw invalid('id');
    const manual = current['origin'] === 'manual';
    // Uno a mano solo tiene una fecha. En los demás, imputarlo a la suya es no imputarlo a otra.
    const opDate = manual ? edit.bookedDate : String(current['op_date']);
    const bookedDate = edit.bookedDate === opDate ? null : edit.bookedDate;
    const amountCents = edit.amountCents ?? null;
    if (amountCents !== null && amountCents !== current['amount_cents']) {
      if (!manual || amountInUse(db, edit.id)) throw invalid('amountCents');
      db.run('UPDATE transactions SET amount_cents = ? WHERE id = ?', [amountCents, edit.id]);
    }

    // Un concepto escrito a mano no lo tocan las reglas de concepto; volver al del banco, sí
    // (ADR-0024). Si no cambia, conserva su origen.
    db.run(
      `UPDATE transactions
       SET description = ?1, booked_date = ?2, note = ?3, op_date = ?5,
           description_source = CASE
             WHEN ?1 IS original_description THEN 'banco'
             WHEN ?1 = description THEN description_source
             ELSE 'manual' END,
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ?4`,
      [edit.description, bookedDate, edit.note, edit.id, opDate],
    );

    if (edit.categoryId !== current['category_id']) {
      if (edit.categoryId !== null) requireSubcategory(db, edit.categoryId);
      db.run(
        `UPDATE transactions SET category_id = ?, category_source = ?, rule_id = NULL
         WHERE id = ?`,
        [edit.categoryId, edit.categoryId === null ? 'ninguna' : 'manual', edit.id],
      );
    }
    return undefined;
  });
}

/** Algo cuadra con el importe del movimiento: cambiarlo lo descuadraría (`canChangeAmount`). */
function amountInUse(db: SqlDb, id: number): boolean {
  return (
    db.value(
      `SELECT 1 WHERE EXISTS (SELECT 1 FROM transaction_splits WHERE transaction_id = ?1)
          OR EXISTS (SELECT 1 FROM shared_expenses WHERE transaction_id = ?1)
          OR EXISTS (SELECT 1 FROM reimbursements
                     WHERE reimbursement_tx_id = ?1 OR expense_tx_id = ?1)
          OR EXISTS (SELECT 1 FROM transfers WHERE outgoing_tx_id = ?1 OR incoming_tx_id = ?1)
          OR EXISTS (SELECT 1 FROM loan_installments WHERE transaction_id = ?1)`,
      [id],
    ) !== undefined
  );
}

/** Añade un movimiento a mano (ADR-0045) y devuelve su id. */
export function createTransaction(db: SqlDb, input: NewTransaction): number {
  if (newTransactionErrors(input).length > 0) throw invalid('campos');
  return db.transaction(() => {
    if (db.value('SELECT 1 FROM accounts WHERE id = ?', [input.accountId]) === undefined) {
      throw invalid('accountId');
    }
    if (input.categoryId !== null) requireSubcategory(db, input.categoryId);
    db.run(
      `INSERT INTO transactions (account_id, op_date, amount_cents, description,
         description_source, note, category_id, category_source, rule_id, origin)
       VALUES (?, ?, ?, ?, 'manual', ?, ?, ?, (SELECT id FROM rules WHERE id = ?), 'manual')`,
      [
        input.accountId,
        input.date,
        input.amountCents,
        input.description.trim(),
        input.note?.trim() || null,
        input.categoryId,
        input.categorySource,
        // Si la regla se ha borrado entretanto, la categoría se queda sin ella.
        input.ruleId,
      ],
    );
    return db.lastInsertId();
  });
}

/**
 * Borra un movimiento, sea a mano o de un extracto (ADR-0045). Las claves ajenas borran sus
 * submovimientos y sus vínculos y dejan pendiente su cuota; los movimientos vinculados se quedan.
 * Con él se va su huella: al reimportar el extracto vuelve a salir como nuevo.
 */
export function deleteTransaction(db: SqlDb, id: number): undefined {
  return db.transaction(() => {
    if (db.value('SELECT 1 FROM transactions WHERE id = ?', [id]) === undefined) {
      throw invalid('id');
    }
    db.run('DELETE FROM transactions WHERE id = ?', [id]);
    return undefined;
  });
}

/** A un movimiento (o a un submovimiento) solo se le asignan subcategorías (ADR-0009). */
export function requireSubcategory(db: SqlDb, id: number): void {
  const found = db.value(
    'SELECT 1 FROM categories WHERE id = ? AND parent_id IS NOT NULL AND archived = 0',
    [id],
  );
  if (found === undefined) throw invalid('categoryId');
}

/** Los parámetros llegan de otro hilo: se comprueba su forma antes de tocar la BD. */
export function transactionEditParam(params: unknown): TransactionEdit {
  if (typeof params !== 'object' || params === null) throw invalid('forma');
  const {
    id,
    description,
    bookedDate,
    categoryId = null,
    note = null,
    amountCents = null,
  } = params as Readonly<Record<string, unknown>>;
  if (!positiveId(id)) throw invalid('id');
  if (typeof description !== 'string') throw invalid('description');
  if (!isIsoDate(bookedDate)) throw invalid('bookedDate');
  if (categoryId !== null && !positiveId(categoryId)) throw invalid('categoryId');
  if (note !== null && typeof note !== 'string') throw invalid('note');
  if (amountCents !== null && !Number.isSafeInteger(amountCents)) throw invalid('amountCents');
  return {
    id,
    description,
    bookedDate,
    categoryId,
    note,
    amountCents: amountCents as number | null,
  };
}

const CATEGORY_SOURCES: readonly CategorySource[] = ['manual', 'regla', 'sugerencia', 'ninguna'];

export function newTransactionParam(params: unknown): NewTransaction {
  if (typeof params !== 'object' || params === null) throw invalid('forma');
  const {
    accountId,
    date,
    amountCents,
    description,
    categoryId = null,
    categorySource,
    ruleId = null,
    note = null,
  } = params as Readonly<Record<string, unknown>>;
  if (!positiveId(accountId)) throw invalid('accountId');
  if (!isIsoDate(date)) throw invalid('date');
  if (!Number.isSafeInteger(amountCents)) throw invalid('amountCents');
  if (typeof description !== 'string') throw invalid('description');
  if (categoryId !== null && !positiveId(categoryId)) throw invalid('categoryId');
  const source = CATEGORY_SOURCES.find((known) => known === categorySource);
  if (!source) throw invalid('categorySource');
  if (ruleId !== null && !positiveId(ruleId)) throw invalid('ruleId');
  if (note !== null && typeof note !== 'string') throw invalid('note');
  return {
    accountId,
    date,
    amountCents: amountCents as number,
    description,
    categoryId,
    categorySource: source,
    ruleId,
    note,
  };
}

export function transactionIdParam(params: unknown): number {
  const id: unknown =
    typeof params === 'object' && params !== null ? (params as { id?: unknown }).id : undefined;
  if (!positiveId(id)) throw invalid('id');
  return id;
}

export const positiveId = (value: unknown): value is number =>
  Number.isSafeInteger(value) && Number(value) > 0;

const invalid = (field: string) => new RangeError(`Movimiento no válido (${field}).`);
