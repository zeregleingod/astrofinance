import { addMonths } from './calendar';

/*
 * Financiaciones (ADR-0040): hipotecas, préstamos, financiaciones y aplazamientos de `loans`,
 * con su cuadro de cuotas. Del cuadro solo se guardan las cuotas que tienen algo propio (su
 * pago o un importe distinto); las demás se deducen de la cuota y la fecha de la primera.
 */

export type LoanKind = 'hipoteca' | 'prestamo' | 'financiacion' | 'aplazamiento';
export type LoanStatus = 'activo' | 'terminado' | 'cancelado';

/**
 * Una cuota guardada en `loan_installments`; `paid` si tiene movimiento enlazado o se marcó como
 * pagada sin él (ADR-0041).
 */
export interface StoredInstallment {
  readonly number: number;
  readonly dueDate: string;
  readonly cents: number;
  readonly paid: boolean;
}

/** Una financiación tal como la lee el worker. */
export interface LoanRow {
  readonly id: number;
  readonly name: string;
  readonly kind: LoanKind;
  readonly lender: string | null;
  readonly status: LoanStatus;
  readonly installmentCents: number;
  readonly installmentsTotal: number;
  readonly firstDueDate: string;
  /** Lo que paga otra persona de cada cuota, y quién; `null` si no se comparte. */
  readonly sharedCents: number | null;
  readonly sharedWith: string | null;
  readonly installments: readonly StoredInstallment[];
}

export interface Installment {
  readonly number: number;
  readonly dueDate: string;
  readonly cents: number;
  /** Lo que te toca a ti de la cuota. */
  readonly mineCents: number;
  readonly paid: boolean;
}

export interface Loan {
  readonly row: LoanRow;
  readonly schedule: readonly Installment[];
  readonly paidCount: number;
  readonly paidCents: number;
  readonly pendingCents: number;
  readonly pendingMineCents: number;
  /** La próxima cuota sin pagar; `null` si están todas. */
  readonly next: Installment | null;
  readonly endDate: string;
  /** En curso: ni terminada ni cancelada, y con cuotas por pagar. */
  readonly active: boolean;
}

/**
 * El cuadro completo. Una cuota guardada dice ella misma si está pagada. Una sin guardar está
 * pagada si lo está una posterior: en una financiación a medias, las cuotas de antes no tienen
 * movimiento importado (ADR-0040). Las que se dan de alta con el diálogo guardan todas las
 * vencidas, también las que se dejan pendientes (ADR-0041).
 */
export function loanSchedule(row: LoanRow): Installment[] {
  const stored = new Map(row.installments.map((i) => [i.number, i]));
  const lastPaid =
    row.status === 'terminado'
      ? row.installmentsTotal
      : row.installments.reduce((max, i) => (i.paid ? Math.max(max, i.number) : max), 0);
  return Array.from({ length: row.installmentsTotal }, (_, k) => {
    const number = k + 1;
    const own = stored.get(number);
    const cents = own?.cents ?? row.installmentCents;
    return {
      number,
      dueDate: own?.dueDate ?? addMonths(row.firstDueDate, k),
      cents,
      mineCents: Math.max(cents - (row.sharedCents ?? 0), 0),
      paid: row.status === 'terminado' || (own ? own.paid : number <= lastPaid),
    };
  });
}

export function describeLoan(row: LoanRow): Loan {
  const schedule = loanSchedule(row);
  const paid = schedule.filter((i) => i.paid);
  const pending = schedule.filter((i) => !i.paid);
  const next = pending[0] ?? null;
  return {
    row,
    schedule,
    paidCount: paid.length,
    paidCents: sum(paid.map((i) => i.cents)),
    pendingCents: sum(pending.map((i) => i.cents)),
    pendingMineCents: sum(pending.map((i) => i.mineCents)),
    next,
    endDate: schedule.at(-1)?.dueDate ?? row.firstDueDate,
    active: row.status === 'activo' && next !== null,
  };
}

export interface LoanGroups {
  /** Las que siguen en curso, de la que termina antes a la que termina después. */
  readonly active: readonly Loan[];
  /** Las terminadas o canceladas, de la más reciente a la más antigua. */
  readonly ended: readonly Loan[];
  /** La cuota de este mes de todas las activas (la próxima de cada una). */
  readonly monthlyCents: number;
  readonly monthlyMineCents: number;
  readonly pendingCents: number;
  readonly pendingMineCents: number;
}

export function groupLoans(rows: readonly LoanRow[]): LoanGroups {
  const loans = rows.map(describeLoan);
  const active = loans
    .filter((l) => l.active)
    .sort((a, b) => a.endDate.localeCompare(b.endDate) || a.row.name.localeCompare(b.row.name));
  return {
    active,
    ended: loans.filter((l) => !l.active).sort((a, b) => b.endDate.localeCompare(a.endDate)),
    monthlyCents: sum(active.map((l) => l.next?.cents ?? 0)),
    monthlyMineCents: sum(active.map((l) => l.next?.mineCents ?? 0)),
    pendingCents: sum(active.map((l) => l.pendingCents)),
    pendingMineCents: sum(active.map((l) => l.pendingMineCents)),
  };
}

/** Lo que toca pagar de una financiación en un mes, y si ya está pagado. */
export interface TimelineCell {
  readonly number: number;
  readonly cents: number;
  readonly mineCents: number;
  readonly paid: boolean;
}

export interface LoanTimeline {
  /** Los meses `AAAA-MM`, seguidos. */
  readonly periods: readonly string[];
  /** Una fila por financiación con alguna cuota en esos meses; `null` en los meses sin cuota. */
  readonly rows: readonly {
    readonly loan: Loan;
    readonly cells: readonly (TimelineCell | null)[];
  }[];
}

/** Las cuotas de `count` meses desde `from` (`AAAA-MM`). */
export function loanTimeline(loans: readonly Loan[], from: string, count: number): LoanTimeline {
  const periods = Array.from({ length: count }, (_, i) => addMonths(`${from}-01`, i).slice(0, 7));
  const rows = loans
    .map((loan) => ({
      loan,
      cells: periods.map((period) => {
        const due = loan.schedule.filter((i) => i.dueDate.startsWith(period));
        const [first] = due;
        if (!first) return null;
        return {
          number: first.number,
          cents: sum(due.map((i) => i.cents)),
          mineCents: sum(due.map((i) => i.mineCents)),
          paid: due.every((i) => i.paid),
        };
      }),
    }))
    .filter((r) => r.cells.some((c) => c !== null));
  return { periods, rows };
}

function sum(values: readonly number[]): number {
  return values.reduce((a, b) => a + b, 0);
}
