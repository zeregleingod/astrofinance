import { TEXTS } from '@ui/texts';
import { formatIsoDate } from '@domain/dates/period';
import type { ManualMovement } from '@domain/imports/lookalike';
import { fill } from '@ui/format/fill-text';

/** «Se parece a uno que añadiste a mano: Luz, 30/01/2026» (ADR-0046). */
export function lookalikeText(movement: ManualMovement): string {
  return fill(TEXTS.imports.lookalike, {
    description: movement.description,
    date: formatIsoDate(movement.date),
  });
}
