import { daysBetween } from './calendar';

/*
 * Qué movimiento paga cada cuota ya vencida de una financiación que se da de alta (ADR-0041).
 * Se busca un cargo del mismo importe a pocos días de la fecha de la cuota. Si su concepto se
 * repite en las otras cuotas (o lleva el nombre o la entidad), se da por bueno; si no, se
 * propone y hay que confirmarlo.
 */

/** Días antes o después de la fecha de la cuota en los que se busca su cargo. */
export const MATCH_WINDOW_DAYS = 5;

export interface InstallmentDue {
  readonly number: number;
  readonly dueDate: string;
}

/** Lo que ya paga un cargo: una cuota de otra financiación o un cobro de un pago fijo. */
export type TakenBy =
  | {
      readonly kind: 'loan';
      readonly name: string;
      readonly number: number;
      readonly total: number;
    }
  | { readonly kind: 'series'; readonly name: string };

/** Un cargo que puede pagar una cuota; `cents` en positivo. */
export interface PaymentCandidate {
  readonly id: number;
  readonly date: string;
  readonly concept: string;
  readonly cents: number;
  /** Si ya paga otra cosa, qué; `null` si está libre. */
  readonly takenBy: TakenBy | null;
}

export type MatchStatus = 'found' | 'maybe' | 'missing';

export interface InstallmentMatch extends InstallmentDue {
  readonly status: MatchStatus;
  readonly candidate: PaymentCandidate | null;
}

export function matchInstallments(
  dues: readonly InstallmentDue[],
  candidates: readonly PaymentCandidate[],
  cents: number,
  hints: readonly (string | null)[],
  windowDays = MATCH_WINDOW_DAYS,
): InstallmentMatch[] {
  const near = (due: InstallmentDue) =>
    candidates
      .filter(
        (c) =>
          c.takenBy === null &&
          c.cents === cents &&
          Math.abs(daysBetween(due.dueDate, c.date)) <= windowDays,
      )
      .sort(
        (a, b) =>
          Math.abs(daysBetween(due.dueDate, a.date)) - Math.abs(daysBetween(due.dueDate, b.date)),
      );
  const windows = dues.map(near);
  const reliable = reliableWords(windows, hints);
  const used = new Set<number>();
  return dues.map((due, k) => {
    const free = (windows[k] ?? []).filter((c) => !used.has(c.id));
    const sure = free.find((c) => words(c.concept).some((w) => reliable.has(w)));
    const candidate = sure ?? free[0] ?? null;
    if (candidate) used.add(candidate.id);
    return {
      ...due,
      status: sure ? 'found' : candidate ? 'maybe' : 'missing',
      candidate,
    };
  });
}

/** Para buscar a mano: primero el importe exacto (o el más parecido) y luego la fecha. */
export function rankCandidates(
  candidates: readonly PaymentCandidate[],
  dueDate: string,
  cents: number,
): PaymentCandidate[] {
  return [...candidates].sort(
    (a, b) =>
      Math.abs(a.cents - cents) - Math.abs(b.cents - cents) ||
      Math.abs(daysBetween(dueDate, a.date)) - Math.abs(daysBetween(dueDate, b.date)) ||
      a.date.localeCompare(b.date),
  );
}

/**
 * Las palabras que hacen fiable un concepto: las del nombre y la entidad, y las que salen en los
 * cargos de al menos dos cuotas distintas.
 */
function reliableWords(
  windows: readonly (readonly PaymentCandidate[])[],
  hints: readonly (string | null)[],
): Set<string> {
  const seen = new Map<string, number>();
  for (const window of windows) {
    const inWindow = new Set(window.flatMap((c) => words(c.concept)));
    for (const w of inWindow) seen.set(w, (seen.get(w) ?? 0) + 1);
  }
  const reliable = new Set(hints.flatMap((h) => (h ? words(h) : [])));
  for (const [w, count] of seen) if (count >= 2) reliable.add(w);
  return reliable;
}

/** Las palabras de cuatro letras o más, sin tildes ni mayúsculas ni cifras. */
function words(text: string): string[] {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^a-zñ]+/u)
    .filter((w) => w.length >= 4);
}
