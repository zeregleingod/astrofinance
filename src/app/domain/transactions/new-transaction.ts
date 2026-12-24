import { isIsoDate } from '../dates/period';
import { parseCents } from '../money/parse-cents';
import type { CategorySource } from '../suggestions/category-suggestion';
import { TRANSACTION_TEXT_MAX } from './transaction-edit';

/** Un movimiento que el usuario añade a mano (ADR-0045), con el importe ya con su signo. */
export interface NewTransaction {
  readonly accountId: number;
  readonly date: string;
  readonly amountCents: number;
  readonly description: string;
  /** Subcategoría, o `null` para dejarlo sin categoría. */
  readonly categoryId: number | null;
  /** De dónde sale la categoría: la elige el usuario o acepta la que se le propone (ADR-0018). */
  readonly categorySource: CategorySource;
  /** La regla que la propuso; `null` si no viene de una regla. */
  readonly ruleId: number | null;
  readonly note: string | null;
}

/** Si el dinero sale o entra: en pantalla el importe se escribe sin signo. */
export type MovementKind = 'gasto' | 'ingreso';

export const movementKind = (amountCents: number): MovementKind =>
  amountCents > 0 ? 'ingreso' : 'gasto';

/**
 * El importe escrito, en céntimos y con el signo de `kind`. Un gasto escrito con su signo menos
 * también vale. `null` si no es un importe, si es cero o si es un ingreso negativo.
 */
export function signedCents(kind: MovementKind, text: string): number | null {
  const cents = parseCents(text);
  if (cents === null || cents === 0) return null;
  if (kind === 'gasto') return -Math.abs(cents);
  return cents > 0 ? cents : null;
}

export type NewTransactionField = 'date' | 'amount' | 'description' | 'category' | 'note';

/** Campos que impiden guardar el movimiento. */
export function newTransactionErrors(movement: NewTransaction): NewTransactionField[] {
  const errors: NewTransactionField[] = [];
  const description = movement.description.trim();
  if (!isIsoDate(movement.date)) errors.push('date');
  if (!Number.isSafeInteger(movement.amountCents) || movement.amountCents === 0) {
    errors.push('amount');
  }
  if (description === '' || description.length > TRANSACTION_TEXT_MAX) errors.push('description');
  if (
    (movement.categoryId === null) !== (movement.categorySource === 'ninguna') ||
    (movement.ruleId !== null && movement.categorySource !== 'regla')
  ) {
    errors.push('category');
  }
  if ((movement.note ?? '').trim().length > TRANSACTION_TEXT_MAX) errors.push('note');
  return errors;
}
