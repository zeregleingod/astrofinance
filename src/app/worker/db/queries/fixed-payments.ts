import type {
  FixedPaymentCharge,
  FixedPaymentKind,
  FixedPaymentRow,
  FixedPaymentStatus,
  Frequency,
  SuggestionAnswer,
} from '@domain/recurring/fixed-payments';
import type { LoanKind, LoanRow, LoanStatus, StoredInstallment } from '@domain/recurring/loans';
import type { SqlDb } from '../sql-db';

/*
 * Pagos fijos y financiaciones de una cuenta (ADR-0040). Una serie o un préstamo es de la cuenta
 * que tiene asignada o, si no tiene ninguna, de la de sus movimientos enlazados.
 */

/** Las suscripciones y recibos de la cuenta, con sus cobros; sin las descartadas. */
export function fixedPayments(db: SqlDb, accountId: number): FixedPaymentRow[] {
  const charges = new Map<number, FixedPaymentCharge[]>();
  for (const row of db.rows(
    `SELECT o.series_id, t.op_date, t.amount_cents
     FROM recurring_occurrences o JOIN transactions t ON t.id = o.transaction_id
     WHERE o.status = 'cumplida' AND t.account_id = ?
     ORDER BY t.op_date, t.id`,
    [accountId],
  )) {
    const id = Number(row['series_id']);
    const list = charges.get(id) ?? [];
    list.push({ date: String(row['op_date']), cents: -Number(row['amount_cents']) });
    charges.set(id, list);
  }
  return db
    .rows(
      `SELECT s.id, s.name, s.kind, s.status, s.frequency, s.anchor_date, s.end_date,
              s.expected_amount_cents
       FROM recurring_series s
       WHERE s.status <> 'descartada'
         AND (s.account_id = ?1
              OR (s.account_id IS NULL AND EXISTS (
                SELECT 1 FROM recurring_occurrences o JOIN transactions t ON t.id = o.transaction_id
                WHERE o.series_id = s.id AND t.account_id = ?1)))
       ORDER BY s.name, s.id`,
      [accountId],
    )
    .map((row) => {
      const expected = row['expected_amount_cents'];
      return {
        id: Number(row['id']),
        name: String(row['name']),
        kind: row['kind'] as FixedPaymentKind,
        status: row['status'] as FixedPaymentStatus,
        frequency: row['frequency'] as Frequency,
        anchorDate: String(row['anchor_date']),
        endDate: row['end_date'] === null ? null : String(row['end_date']),
        expectedCents: expected === null ? null : -Number(expected),
        charges: charges.get(Number(row['id'])) ?? [],
      };
    });
}

/** Las financiaciones de la cuenta, con las cuotas guardadas de su cuadro. */
export function loans(db: SqlDb, accountId: number): LoanRow[] {
  const installments = new Map<number, StoredInstallment[]>();
  for (const row of db.rows(
    `SELECT loan_id, number, due_date, amount_cents,
            transaction_id IS NOT NULL OR paid_off_book = 1 AS paid
     FROM loan_installments ORDER BY loan_id, number`,
  )) {
    const id = Number(row['loan_id']);
    const list = installments.get(id) ?? [];
    list.push({
      number: Number(row['number']),
      dueDate: String(row['due_date']),
      cents: Number(row['amount_cents']),
      paid: Number(row['paid']) === 1,
    });
    installments.set(id, list);
  }
  return db
    .rows(
      `SELECT l.id, l.name, l.kind, l.lender, l.status, l.installment_cents,
              l.installments_total, l.first_due_date, l.shared_cents, p.name AS person
       FROM loans l LEFT JOIN people p ON p.id = l.shared_person_id
       WHERE l.account_id = ?1
          OR (l.account_id IS NULL AND EXISTS (
            SELECT 1 FROM loan_installments i JOIN transactions t ON t.id = i.transaction_id
            WHERE i.loan_id = l.id AND t.account_id = ?1))
       ORDER BY l.name, l.id`,
      [accountId],
    )
    .map((row) => ({
      id: Number(row['id']),
      name: String(row['name']),
      kind: row['kind'] as LoanKind,
      lender: row['lender'] === null ? null : String(row['lender']),
      status: row['status'] as LoanStatus,
      installmentCents: Number(row['installment_cents']),
      installmentsTotal: Number(row['installments_total']),
      firstDueDate: String(row['first_due_date']),
      sharedCents: row['shared_cents'] === null ? null : Number(row['shared_cents']),
      sharedWith: row['person'] === null ? null : String(row['person']),
      installments: installments.get(Number(row['id'])) ?? [],
    }));
}

/** Acepta una sugerencia (pasa a confirmada) o la descarta; solo si sigue siendo sugerencia. */
export function resolveSuggestion(db: SqlDb, change: SuggestionAnswer): undefined {
  db.run(`UPDATE recurring_series SET status = ? WHERE id = ? AND status = 'sugerida'`, [
    change.accept ? 'confirmada' : 'descartada',
    change.id,
  ]);
  return undefined;
}

/** Los parámetros llegan de otro hilo: se comprueba su forma antes de tocar la BD. */
export function suggestionAnswerParam(params: unknown): SuggestionAnswer {
  const value = typeof params === 'object' && params !== null ? params : {};
  const { id, accept } = value as { id?: unknown; accept?: unknown };
  if (!Number.isSafeInteger(id) || Number(id) <= 0 || typeof accept !== 'boolean') {
    throw new RangeError('Respuesta a la sugerencia no válida.');
  }
  return { id: Number(id), accept };
}
