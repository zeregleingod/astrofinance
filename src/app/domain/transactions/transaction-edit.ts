import { isIsoDate } from '../dates/period';

/** Longitud máxima del concepto y de las observaciones, como en el esquema. */
export const TRANSACTION_TEXT_MAX = 500;

/**
 * Lo que el usuario puede cambiar de un movimiento ya guardado (T5.2). En los importados, el
 * importe, la fecha original, la cuenta y el concepto del banco son del extracto y no se editan
 * (ADR-0016). En los añadidos a mano también se cambia el importe (ADR-0045).
 */
export interface TransactionEdit {
  readonly id: number;
  /** Concepto que se muestra; el del banco se conserva aparte (ADR-0007). */
  readonly description: string;
  /**
   * Fecha imputada `AAAA-MM-DD`: la original si no se quiere imputar a otro día. En un movimiento
   * a mano es su única fecha.
   */
  readonly bookedDate: string;
  /** Subcategoría, o `null` para dejarlo sin categoría. */
  readonly categoryId: number | null;
  readonly note: string | null;
  /** El importe nuevo de un movimiento a mano; sin él (o `null`), no cambia. */
  readonly amountCents?: number | null;
}

export type TransactionEditField = 'description' | 'bookedDate' | 'note' | 'amount';

/** Campos que impiden guardar el cambio. */
export function transactionEditErrors(
  edit: Pick<TransactionEdit, 'description' | 'bookedDate' | 'note' | 'amountCents'>,
): TransactionEditField[] {
  const errors: TransactionEditField[] = [];
  const description = edit.description.trim();
  if (description === '' || description.length > TRANSACTION_TEXT_MAX) errors.push('description');
  if (!isIsoDate(edit.bookedDate)) errors.push('bookedDate');
  if ((edit.note ?? '').trim().length > TRANSACTION_TEXT_MAX) errors.push('note');
  const amount = edit.amountCents ?? null;
  if (amount !== null && (!Number.isSafeInteger(amount) || amount === 0)) {
    errors.push('amount');
  }
  return errors;
}

/** El cambio tal como se guarda: textos sin espacios en los extremos y observación vacía a `null`. */
export function normalizeTransactionEdit(edit: TransactionEdit): TransactionEdit {
  return {
    ...edit,
    description: edit.description.trim(),
    note: edit.note?.trim() || null,
  };
}
