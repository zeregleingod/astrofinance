import { isIsoDate } from '@domain/dates/period';
import { addDays, addMonths } from '@domain/recurring/calendar';
import {
  MATCH_WINDOW_DAYS,
  matchInstallments,
  type InstallmentDue,
  type InstallmentMatch,
  type PaymentCandidate,
  type TakenBy,
} from '@domain/recurring/installment-match';
import {
  validateLoanDraft,
  type CandidateSearch,
  type InstallmentDecision,
  type LoanDetail,
  type LoanDraft,
  type LoanSave,
  type LoanSaveResult,
  type MatchRequest,
  type Person,
} from '@domain/recurring/loan-draft';
import type { LoanKind, LoanStatus } from '@domain/recurring/loans';
import { normalizeSearch } from '@domain/reports/transaction-table';
import type { SqlDb, SqlRow } from '../sql-db';
import { requireSubcategory } from './transactions';

/*
 * Alta, edición y borrado de financiaciones, y la búsqueda del movimiento de cada cuota
 * (ADR-0041). Las cuotas vencidas se guardan todas, también las pendientes: así una cuota que se
 * deja sin pagar no se da por pagada porque lo esté una posterior.
 */

/** Como mucho, los cargos que se enseñan en una búsqueda. */
const SEARCH_LIMIT = 200;

const KINDS: readonly LoanKind[] = ['hipoteca', 'prestamo', 'financiacion', 'aplazamiento'];
const STATUSES: readonly LoanStatus[] = ['activo', 'terminado', 'cancelado'];

/** Las personas con las que se puede compartir, por nombre. */
export function people(db: SqlDb): Person[] {
  return db
    .rows('SELECT id, name FROM people WHERE archived = 0 ORDER BY name, id')
    .map((r) => ({ id: Number(r['id']), name: String(r['name']) }));
}

export function saveLoan(db: SqlDb, input: LoanSave): LoanSaveResult {
  const { draft } = input;
  return db.transaction((): LoanSaveResult => {
    const taken = db.value('SELECT 1 FROM loans WHERE name = ? COLLATE NOCASE AND id IS NOT ?', [
      draft.name.trim(),
      input.id,
    ]);
    if (taken !== undefined) return { ok: false, error: 'nameTaken' };
    if (draft.categoryId !== null) requireSubcategory(db, draft.categoryId);
    const personId = sharedPerson(db, draft);
    const values = [
      draft.name.trim(),
      draft.kind,
      blankToNull(draft.lender),
      draft.accountId,
      draft.categoryId,
      draft.principalCents,
      draft.annualRateBp,
      draft.installmentCents,
      draft.installmentsTotal,
      draft.firstDueDate,
      personId,
      personId === null ? null : draft.sharedCents,
    ];
    let id: number;
    if (input.id === null) {
      db.run(
        `INSERT INTO loans (name, kind, lender, account_id, category_id, principal_cents,
           annual_rate_bp, installment_cents, installments_total, first_due_date,
           shared_person_id, shared_cents)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        values,
      );
      id = db.lastInsertId();
    } else {
      id = input.id;
      if (db.value('SELECT 1 FROM loans WHERE id = ?', [id]) === undefined) throw invalid('id');
      db.run(
        `UPDATE loans SET name = ?, kind = ?, lender = ?, account_id = ?, category_id = ?,
           principal_cents = ?, annual_rate_bp = ?, installment_cents = ?,
           installments_total = ?, first_due_date = ?, shared_person_id = ?, shared_cents = ?
         WHERE id = ?`,
        [...values, id],
      );
      db.run('DELETE FROM loan_installments WHERE loan_id = ? AND number > ?', [
        id,
        draft.installmentsTotal,
      ]);
    }
    // Primero se sueltan las cuotas que se deciden, por si un movimiento cambia de cuota.
    for (const { number } of input.installments) {
      db.run('DELETE FROM loan_installments WHERE loan_id = ? AND number = ?', [id, number]);
    }
    for (const decision of input.installments) {
      db.run(
        `INSERT INTO loan_installments (loan_id, number, due_date, amount_cents, transaction_id,
           paid_off_book)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          id,
          decision.number,
          addMonths(draft.firstDueDate, decision.number - 1),
          draft.installmentCents,
          decision.transactionId,
          decision.transactionId === null && decision.paidOffBook ? 1 : 0,
        ],
      );
    }
    // Las demás cuotas guardadas siguen a la fecha y la cuota nuevas.
    for (const row of db.rows('SELECT number FROM loan_installments WHERE loan_id = ?', [id])) {
      const number = Number(row['number']);
      db.run(
        `UPDATE loan_installments SET due_date = ?, amount_cents = ?
         WHERE loan_id = ? AND number = ?`,
        [addMonths(draft.firstDueDate, number - 1), draft.installmentCents, id, number],
      );
    }
    return { ok: true, id };
  });
}

/** La persona con la que se comparte: la elegida, o una nueva (o una que ya se llamaba así). */
function sharedPerson(db: SqlDb, draft: LoanDraft): number | null {
  if (draft.sharedPersonId !== null) {
    if (db.value('SELECT 1 FROM people WHERE id = ?', [draft.sharedPersonId]) === undefined) {
      throw invalid('sharedPersonId');
    }
    return draft.sharedPersonId;
  }
  const name = (draft.sharedPersonName ?? '').trim();
  if (name === '') return null;
  const existing = db.value('SELECT id FROM people WHERE name = ? COLLATE NOCASE', [name]);
  if (existing !== undefined) return Number(existing);
  db.run('INSERT INTO people (name) VALUES (?)', [name]);
  return db.lastInsertId();
}

export function loanDetail(db: SqlDb, id: number): LoanDetail {
  const [row] = db.rows('SELECT * FROM loans WHERE id = ?', [id]);
  if (!row) throw invalid('id');
  const installments = db
    .rows(
      `SELECT i.number, i.paid_off_book, ${CANDIDATE_COLUMNS}
       FROM loan_installments i LEFT JOIN transactions t ON t.id = i.transaction_id
       WHERE i.loan_id = ?1 ORDER BY i.number`,
      [id],
    )
    .map((r) => ({
      number: Number(r['number']),
      transaction: r['id'] === null ? null : candidate(r),
      paidOffBook: Number(r['paid_off_book']) === 1,
    }));
  return {
    id,
    status: row['status'] as LoanStatus,
    draft: {
      name: String(row['name']),
      kind: row['kind'] as LoanKind,
      lender: nullableText(row['lender']),
      accountId: Number(row['account_id']),
      categoryId: nullableNumber(row['category_id']),
      installmentCents: Number(row['installment_cents']),
      installmentsTotal: Number(row['installments_total']),
      firstDueDate: String(row['first_due_date']),
      principalCents: nullableNumber(row['principal_cents']),
      annualRateBp: nullableNumber(row['annual_rate_bp']),
      sharedPersonId: nullableNumber(row['shared_person_id']),
      sharedPersonName: null,
      sharedCents: nullableNumber(row['shared_cents']),
    },
    installments,
  };
}

/**
 * Lo que ya paga cada cargo: una cuota de otra financiación (la que se edita no cuenta, `?1`) o
 * un cobro de un pago fijo. Para leer junto a `transactions t`.
 */
const CANDIDATE_COLUMNS = /* sql */ `
  t.id, t.op_date, t.description, -t.amount_cents AS cents,
  (SELECT l.name FROM loan_installments li JOIN loans l ON l.id = li.loan_id
   WHERE li.transaction_id = t.id AND li.loan_id IS NOT ?1) AS loan_name,
  (SELECT li.number FROM loan_installments li
   WHERE li.transaction_id = t.id AND li.loan_id IS NOT ?1) AS loan_number,
  (SELECT l.installments_total FROM loan_installments li JOIN loans l ON l.id = li.loan_id
   WHERE li.transaction_id = t.id AND li.loan_id IS NOT ?1) AS loan_total,
  (SELECT s.name FROM recurring_occurrences o JOIN recurring_series s ON s.id = o.series_id
   WHERE o.transaction_id = t.id) AS series_name`;

function candidate(r: SqlRow): PaymentCandidate {
  let takenBy: TakenBy | null = null;
  if (r['loan_name'] !== null) {
    takenBy = {
      kind: 'loan',
      name: String(r['loan_name']),
      number: Number(r['loan_number']),
      total: Number(r['loan_total']),
    };
  } else if (r['series_name'] !== null) {
    takenBy = { kind: 'series', name: String(r['series_name']) };
  }
  return {
    id: Number(r['id']),
    date: String(r['op_date']),
    concept: String(r['description']),
    cents: Number(r['cents']),
    takenBy,
  };
}

/** Los cargos de la cuenta que pueden pagar una cuota, por fecha. */
export function paymentCandidates(db: SqlDb, search: CandidateSearch): PaymentCandidate[] {
  const query = normalizeSearch(search.query);
  return db
    .rows(
      `SELECT ${CANDIDATE_COLUMNS}
       FROM transactions t
       WHERE t.account_id = ?2 AND t.amount_cents < 0
         AND (?3 IS NULL OR t.op_date >= ?3) AND (?4 IS NULL OR t.op_date <= ?4)
         AND (?5 IS NULL OR t.amount_cents = -?5)
       ORDER BY t.op_date, t.id`,
      [search.loanId, search.accountId, search.from, search.to, search.cents],
    )
    .map(candidate)
    .filter((c) => query === '' || normalizeSearch(c.concept).includes(query))
    .slice(0, SEARCH_LIMIT);
}

/** El movimiento que parece pagar cada cuota vencida (ADR-0041). */
export function proposeInstallmentLinks(db: SqlDb, request: MatchRequest): InstallmentMatch[] {
  const dates = request.dues.map((d) => d.dueDate).sort();
  const [first] = dates;
  const last = dates.at(-1);
  if (first === undefined || last === undefined) return [];
  const candidates = paymentCandidates(db, {
    accountId: request.accountId,
    loanId: request.loanId,
    from: addDays(first, -MATCH_WINDOW_DAYS),
    to: addDays(last, MATCH_WINDOW_DAYS),
    cents: request.cents,
    query: '',
  });
  return matchInstallments(request.dues, candidates, request.cents, request.hints);
}

/** Terminar antes (`cancelado`) o volver a activar una financiación. */
export function setLoanStatus(db: SqlDb, change: { id: number; status: LoanStatus }): undefined {
  db.run('UPDATE loans SET status = ? WHERE id = ?', [change.status, change.id]);
  return undefined;
}

/** Borra la financiación y sus cuotas; los movimientos se quedan, sin enlace. */
export function deleteLoan(db: SqlDb, id: number): undefined {
  db.run('DELETE FROM loans WHERE id = ?', [id]);
  return undefined;
}

/* Los parámetros llegan de otro hilo: se comprueba su forma antes de tocar la BD. */

export function loanSaveParam(params: unknown): LoanSave {
  const { id, draft, installments } = record(params);
  if (id !== null && !isId(id)) throw invalid('id');
  const parsed = draftParam(draft);
  if (Object.keys(validateLoanDraft(parsed)).length > 0) throw invalid('draft');
  if (!Array.isArray(installments)) throw invalid('installments');
  const decisions = installments.map((value): InstallmentDecision => {
    const { number, transactionId, paidOffBook } = record(value);
    if (!isId(number) || number > parsed.installmentsTotal) throw invalid('number');
    if (transactionId !== null && !isId(transactionId)) throw invalid('transactionId');
    if (typeof paidOffBook !== 'boolean') throw invalid('paidOffBook');
    return { number, transactionId, paidOffBook };
  });
  if (new Set(decisions.map((d) => d.number)).size !== decisions.length) throw invalid('number');
  return { id, draft: parsed, installments: decisions };
}

function draftParam(value: unknown): LoanDraft {
  const r = record(value);
  if (typeof r['name'] !== 'string') throw invalid('name');
  if (!KINDS.includes(r['kind'] as LoanKind)) throw invalid('kind');
  if (!isId(r['accountId'])) throw invalid('accountId');
  if (typeof r['firstDueDate'] !== 'string') throw invalid('firstDueDate');
  return {
    name: r['name'],
    kind: r['kind'] as LoanKind,
    lender: optionalText(r['lender'], 'lender'),
    accountId: r['accountId'],
    categoryId: optionalId(r['categoryId'], 'categoryId'),
    installmentCents: integer(r['installmentCents'], 'installmentCents'),
    installmentsTotal: integer(r['installmentsTotal'], 'installmentsTotal'),
    firstDueDate: r['firstDueDate'],
    principalCents: optionalInteger(r['principalCents'], 'principalCents'),
    annualRateBp: optionalInteger(r['annualRateBp'], 'annualRateBp'),
    sharedPersonId: optionalId(r['sharedPersonId'], 'sharedPersonId'),
    sharedPersonName: optionalText(r['sharedPersonName'], 'sharedPersonName'),
    sharedCents: optionalInteger(r['sharedCents'], 'sharedCents'),
  };
}

export function loanIdParam(params: unknown): number {
  const { id } = record(params);
  if (!isId(id)) throw invalid('id');
  return id;
}

export function loanStatusParam(params: unknown): { id: number; status: LoanStatus } {
  const { id, status } = record(params);
  if (!isId(id)) throw invalid('id');
  if (!STATUSES.includes(status as LoanStatus)) throw invalid('status');
  return { id, status: status as LoanStatus };
}

export function candidateSearchParam(params: unknown): CandidateSearch {
  const { accountId, loanId, from, to, cents, query } = record(params);
  if (!isId(accountId)) throw invalid('accountId');
  if (from !== null && !isIsoDate(from)) throw invalid('from');
  if (to !== null && !isIsoDate(to)) throw invalid('to');
  if (typeof query !== 'string' || query.length > 200) throw invalid('query');
  return {
    accountId,
    loanId: optionalId(loanId, 'loanId'),
    from,
    to,
    cents: optionalId(cents, 'cents'),
    query,
  };
}

export function matchRequestParam(params: unknown): MatchRequest {
  const { accountId, loanId, cents, dues, hints } = record(params);
  if (!isId(accountId)) throw invalid('accountId');
  if (!isId(cents)) throw invalid('cents');
  if (!Array.isArray(dues) || !Array.isArray(hints)) throw invalid('dues');
  return {
    accountId,
    loanId: optionalId(loanId, 'loanId'),
    cents,
    dues: dues.map((value): InstallmentDue => {
      const { number, dueDate } = record(value);
      if (!isId(number) || !isIsoDate(dueDate)) throw invalid('dues');
      return { number, dueDate };
    }),
    hints: hints.map((h) => optionalText(h, 'hints')),
  };
}

type Fields = Readonly<Record<string, unknown>>;

function record(value: unknown): Fields {
  if (typeof value !== 'object' || value === null) throw invalid('forma');
  return value as Fields;
}

function isId(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) > 0;
}

function integer(value: unknown, field: string): number {
  if (!Number.isSafeInteger(value)) throw invalid(field);
  return value as number;
}

function optionalInteger(value: unknown, field: string): number | null {
  return value === null ? null : integer(value, field);
}

function optionalId(value: unknown, field: string): number | null {
  if (value === null || value === undefined) return null;
  if (!isId(value)) throw invalid(field);
  return value;
}

function optionalText(value: unknown, field: string): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string' || value.length > 200) throw invalid(field);
  return value;
}

function blankToNull(text: string | null): string | null {
  const trimmed = (text ?? '').trim();
  return trimmed === '' ? null : trimmed;
}

function nullableText(value: unknown): string | null {
  return value === null ? null : String(value);
}

function nullableNumber(value: unknown): number | null {
  return value === null ? null : Number(value);
}

const invalid = (field: string) => new RangeError(`Financiación no válida (${field}).`);
