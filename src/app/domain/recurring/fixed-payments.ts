import { addDays, addMonths } from './calendar';

/*
 * Pagos fijos (ADR-0040): suscripciones y recibos que se repiten. Cada uno es una serie de
 * `recurring_series` y sus cobros, los movimientos enlazados en `recurring_occurrences`.
 */

export type Frequency = 'semanal' | 'mensual' | 'trimestral' | 'semestral' | 'anual' | 'unica';

/** Suscripción (plataformas, gimnasio, tarifas) o recibo (seguros, impuestos…). */
export type FixedPaymentKind = 'suscripcion' | 'recibo';

/** Las descartadas no se leen. */
export type FixedPaymentStatus = 'sugerida' | 'confirmada' | 'finalizada';

/** Un cobro: su fecha y lo pagado, en céntimos y en positivo. */
export interface FixedPaymentCharge {
  readonly date: string;
  readonly cents: number;
}

/** Una serie tal como la lee el worker, con sus cobros del más antiguo al más reciente. */
export interface FixedPaymentRow {
  readonly id: number;
  readonly name: string;
  readonly kind: FixedPaymentKind;
  readonly status: FixedPaymentStatus;
  readonly frequency: Frequency;
  readonly anchorDate: string;
  readonly endDate: string | null;
  /** Lo que se espera pagar, en positivo; `null` si aún no se sabe. */
  readonly expectedCents: number | null;
  readonly charges: readonly FixedPaymentCharge[];
}

/** Lo que responde el usuario a una serie sugerida: añadirla o descartarla. */
export interface SuggestionAnswer {
  readonly id: number;
  readonly accept: boolean;
}

/** El último cambio de precio: de cuánto a cuánto y desde qué cobro. */
export interface PriceChange {
  readonly fromCents: number;
  readonly toCents: number;
  readonly date: string;
}

export interface FixedPayment {
  readonly row: FixedPaymentRow;
  /** Lo que cuesta cada vez: el último cobro, o lo esperado si aún no hay ninguno. */
  readonly currentCents: number | null;
  /** Lo que supone al mes, de media (un anual, su doceava parte). */
  readonly perMonthCents: number;
  /** El primer cobro, o `null` si no hay ninguno. */
  readonly since: string | null;
  readonly lastCharge: FixedPaymentCharge | null;
  /** El próximo cobro previsto; `null` si está finalizada o es de pago único. */
  readonly next: string | null;
  readonly lastChange: PriceChange | null;
  /** Si `lastChange` es de los últimos trece meses: se marca como «subió» o «bajó». */
  readonly recentChange: PriceChange | null;
  /** Lo pagado en el año de `today`. */
  readonly yearCents: number;
}

const MONTHS_PER: Readonly<Record<Frequency, number | null>> = {
  semanal: null,
  mensual: 1,
  trimestral: 3,
  semestral: 6,
  anual: 12,
  unica: null,
};

/** La fecha `count` periodos después de `date`; `null` en los de pago único. */
export function nextDate(date: string, frequency: Frequency, count = 1): string | null {
  if (frequency === 'semanal') return addDays(date, 7 * count);
  const months = MONTHS_PER[frequency];
  return months === null ? null : addMonths(date, months * count);
}

/** Lo que supone al mes un importe que se paga con esa frecuencia. */
export function monthlyCents(cents: number, frequency: Frequency): number {
  if (frequency === 'semanal') return Math.round((cents * 52) / 12);
  const months = MONTHS_PER[frequency];
  return months === null ? 0 : Math.round(cents / months);
}

/** El último cambio de importe entre dos cobros seguidos. */
export function lastPriceChange(charges: readonly FixedPaymentCharge[]): PriceChange | null {
  for (let i = charges.length - 1; i > 0; i--) {
    const before = charges[i - 1];
    const after = charges[i];
    if (before && after && before.cents !== after.cents) {
      return { fromCents: before.cents, toCents: after.cents, date: after.date };
    }
  }
  return null;
}

/** Todo lo que se enseña de un pago fijo a fecha `today`. */
export function describeFixedPayment(row: FixedPaymentRow, today: string): FixedPayment {
  const lastCharge = row.charges.at(-1) ?? null;
  const currentCents = lastCharge?.cents ?? row.expectedCents;
  const lastChange = lastPriceChange(row.charges);
  const year = today.slice(0, 4);
  return {
    row,
    currentCents,
    perMonthCents: row.status === 'finalizada' ? 0 : monthlyCents(currentCents ?? 0, row.frequency),
    since: row.charges[0]?.date ?? null,
    lastCharge,
    next: row.status === 'finalizada' ? null : upcoming(row, lastCharge, today),
    lastChange,
    recentChange: lastChange && lastChange.date >= addMonths(today, -13) ? lastChange : null,
    yearCents: row.charges
      .filter((c) => c.date.startsWith(year))
      .reduce((sum, c) => sum + c.cents, 0),
  };
}

/**
 * Tras el último cobro, el siguiente periodo. Sin cobros, la primera fecha de la serie que no
 * haya pasado; si ya terminó (`endDate`), ninguna.
 */
function upcoming(
  row: FixedPaymentRow,
  lastCharge: FixedPaymentCharge | null,
  today: string,
): string | null {
  let next: string | null = lastCharge ? nextDate(lastCharge.date, row.frequency) : row.anchorDate;
  if (!lastCharge) {
    for (let guard = 0; next !== null && next < today && guard < 600; guard++) {
      next = nextDate(next, row.frequency);
    }
  }
  if (next === null || (row.endDate !== null && next > row.endDate)) return null;
  return next;
}

/** Lo pagado cada mes (0–11) del año indicado. */
export function chargesByMonth(row: FixedPaymentRow, year: number): number[] {
  const months = Array.from({ length: 12 }, () => 0);
  const prefix = String(year);
  for (const charge of row.charges) {
    if (!charge.date.startsWith(prefix)) continue;
    const month = Number(charge.date.slice(5, 7)) - 1;
    months[month] = (months[month] ?? 0) + charge.cents;
  }
  return months;
}

/** Los pagos fijos en vigor, por tipo; las sugeridas y las finalizadas, aparte. */
export interface FixedPaymentGroups {
  readonly subscriptions: readonly FixedPayment[];
  readonly bills: readonly FixedPayment[];
  readonly suggestions: readonly FixedPayment[];
  readonly ended: readonly FixedPayment[];
  /** Los cambios de precio del año de `today`, del más reciente al más antiguo. */
  readonly changesThisYear: readonly FixedPayment[];
  readonly perMonthCents: number;
}

/** Reparte las series y las ordena: las que más cuestan al mes, primero. */
export function groupFixedPayments(
  rows: readonly FixedPaymentRow[],
  today: string,
): FixedPaymentGroups {
  const all = rows.map((row) => describeFixedPayment(row, today));
  const byCost = (a: FixedPayment, b: FixedPayment) =>
    b.perMonthCents - a.perMonthCents || a.row.name.localeCompare(b.row.name);
  const active = all.filter((p) => p.row.status === 'confirmada').sort(byCost);
  const year = today.slice(0, 4);
  return {
    subscriptions: active.filter((p) => p.row.kind === 'suscripcion'),
    bills: active.filter((p) => p.row.kind === 'recibo'),
    suggestions: all.filter((p) => p.row.status === 'sugerida'),
    ended: all
      .filter((p) => p.row.status === 'finalizada')
      .sort((a, b) => (b.lastCharge?.date ?? '').localeCompare(a.lastCharge?.date ?? '')),
    changesThisYear: active
      .filter((p) => p.lastChange?.date.startsWith(year))
      .sort((a, b) => (b.lastChange?.date ?? '').localeCompare(a.lastChange?.date ?? '')),
    perMonthCents: active.reduce((sum, p) => sum + p.perMonthCents, 0),
  };
}
