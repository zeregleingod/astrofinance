import type {
  InstallmentDue,
  InstallmentMatch,
  PaymentCandidate,
} from '@domain/recurring/installment-match';
import type { InstallmentDecision, StoredDecision } from '@domain/recurring/loan-draft';

/*
 * El paso 2 del alta de una financiación (ADR-0041): qué pasa con cada cuota ya vencida.
 */

/**
 * - `found`: el movimiento se encontró solo.
 * - `chosen`: lo eligió el usuario (o lo confirmó).
 * - `maybe`: se encontró uno que hay que confirmar.
 * - `missing`: no se encontró ninguno.
 * - `offBook`: pagada sin movimiento en la app.
 * - `pending`: el usuario la deja sin pagar.
 */
export type RowStatus = 'found' | 'chosen' | 'maybe' | 'missing' | 'offBook' | 'pending';

export interface InstallmentRow extends InstallmentDue {
  readonly status: RowStatus;
  readonly candidate: PaymentCandidate | null;
}

/** Las cuotas vencidas a hoy (la de hoy incluida). */
export function pastDues(dates: readonly string[], today: string): InstallmentDue[] {
  return dates.map((dueDate, k) => ({ number: k + 1, dueDate })).filter((d) => d.dueDate <= today);
}

/**
 * Lo que ya se sabe de cada cuota al editar: lo guardado y, en las que no se guardaron pero son
 * anteriores a la última pagada, que están pagadas (ADR-0040). El resto, `null`: se busca.
 */
export function storedRows(
  dues: readonly InstallmentDue[],
  stored: readonly StoredDecision[],
): (InstallmentRow | null)[] {
  const byNumber = new Map(stored.map((s) => [s.number, s]));
  const lastPaid = stored.reduce(
    (max, s) => (s.transaction !== null || s.paidOffBook ? Math.max(max, s.number) : max),
    0,
  );
  return dues.map((due) => {
    const own = byNumber.get(due.number);
    if (own?.transaction) return { ...due, status: 'chosen', candidate: own.transaction };
    if (own) return { ...due, status: own.paidOffBook ? 'offBook' : 'pending', candidate: null };
    return due.number <= lastPaid ? { ...due, status: 'offBook', candidate: null } : null;
  });
}

/** Junta lo ya sabido con lo que propone el worker para las demás. */
export function mergeRows(
  known: readonly (InstallmentRow | null)[],
  matches: readonly InstallmentMatch[],
  dues: readonly InstallmentDue[],
): InstallmentRow[] {
  const byNumber = new Map(matches.map((m) => [m.number, m]));
  return dues.map((due, k) => {
    const own = known[k];
    if (own) return own;
    const match = byNumber.get(due.number);
    return match
      ? { ...due, status: match.status, candidate: match.candidate }
      : { ...due, status: 'missing', candidate: null };
  });
}

/** Lo que se guarda: lo que está por confirmar se queda pendiente. */
export function decisions(rows: readonly InstallmentRow[]): InstallmentDecision[] {
  return rows.map((row) => ({
    number: row.number,
    transactionId:
      (row.status === 'found' || row.status === 'chosen') && row.candidate
        ? row.candidate.id
        : null,
    paidOffBook: row.status === 'offBook',
  }));
}

export interface RowCounts {
  readonly ready: number;
  readonly maybe: number;
  readonly missing: number;
}

/** Listas (con movimiento, pagadas sin él o dejadas pendientes), por confirmar y sin nada. */
export function rowCounts(rows: readonly InstallmentRow[]): RowCounts {
  return {
    ready: rows.filter((r) => r.status !== 'maybe' && r.status !== 'missing').length,
    maybe: rows.filter((r) => r.status === 'maybe').length,
    missing: rows.filter((r) => r.status === 'missing').length,
  };
}

/** Los movimientos que ya pagan una cuota de esta financiación, con su número. */
export function linkedHere(rows: readonly InstallmentRow[]): Map<number, number> {
  return new Map(
    rows
      .filter((r) => (r.status === 'found' || r.status === 'chosen') && r.candidate)
      .map((r) => [r.candidate?.id ?? 0, r.number]),
  );
}
