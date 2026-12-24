import { daysBetween } from '../recurring/calendar';

/**
 * Días de diferencia, como mucho, entre un movimiento a mano y el del fichero que se le parece:
 * el banco puede apuntar un pago con tarjeta días después de hacerlo.
 */
export const LOOKALIKE_DAYS = 5;

/** Un movimiento que el usuario añadió a mano (ADR-0045), para compararlo con los que importa. */
export interface ManualMovement {
  readonly id: number;
  readonly date: string;
  readonly amountCents: number;
  readonly description: string;
}

/** Lo que se compara de un movimiento del fichero. */
export interface LookalikeCandidate {
  /** Fecha `AAAA-MM-DD`, o `''` si aún no se sabe: no se parece a ninguno. */
  readonly date: string;
  readonly amountCents: number;
  /** Ya está guardado: no se compara. */
  readonly duplicate: boolean;
}

/**
 * El movimiento a mano al que se parece cada uno del fichero, en el mismo orden, o `null`
 * (ADR-0046): el mismo importe y una fecha cercana. El concepto no cuenta, porque el del banco
 * casi nunca es el que escribe el usuario. Cada uno a mano se empareja con uno solo, el de fecha
 * más próxima: dos cafés iguales y uno apuntado a mano dan un único aviso.
 */
export function findLookalikes(
  candidates: readonly LookalikeCandidate[],
  manual: readonly ManualMovement[],
): (ManualMovement | null)[] {
  const byAmount = new Map<number, ManualMovement[]>();
  for (const movement of manual) {
    const same = byAmount.get(movement.amountCents);
    if (same) same.push(movement);
    else byAmount.set(movement.amountCents, [movement]);
  }

  const pairs = candidates.flatMap((candidate, index) =>
    candidate.duplicate || candidate.date === ''
      ? []
      : (byAmount.get(candidate.amountCents) ?? [])
          .map((movement) => ({
            index,
            movement,
            days: Math.abs(daysBetween(movement.date, candidate.date)),
          }))
          .filter((pair) => pair.days <= LOOKALIKE_DAYS),
  );
  pairs.sort((a, b) => a.days - b.days);

  const found = candidates.map((): ManualMovement | null => null);
  const used = new Set<number>();
  for (const { index, movement } of pairs) {
    if (found[index] || used.has(movement.id)) continue;
    found[index] = movement;
    used.add(movement.id);
  }
  return found;
}
