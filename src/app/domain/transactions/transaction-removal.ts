import type { TransactionRow } from '../reports/transaction-row';

/**
 * Lo que pasa con lo demás al borrar un movimiento (ADR-0045):
 * - `submovimientos`: se borran con él.
 * - `devuelto`: los ingresos que lo devuelven se quedan, sin el vínculo.
 * - `devuelve`: los gastos que devuelve se quedan y vuelven a contar enteros.
 * - `traspaso`: la otra parte del traspaso se queda, sin el vínculo.
 * - `cuota`: su cuota vuelve a estar pendiente.
 * - `extracto`: al volver a importar el extracto sale otra vez como nuevo.
 */
export type RemovalEffect =
  'submovimientos' | 'devuelto' | 'devuelve' | 'traspaso' | 'cuota' | 'extracto';

export function removalEffects(
  row: Pick<TransactionRow, 'splits' | 'links' | 'installment' | 'manual'>,
): RemovalEffect[] {
  const linked = (kind: TransactionRow['links'][number]['kind']) =>
    row.links.some((link) => link.kind === kind);
  const effects: RemovalEffect[] = [];
  if (row.splits.length > 0) effects.push('submovimientos');
  if (linked('refundedBy')) effects.push('devuelto');
  if (linked('refunds')) effects.push('devuelve');
  if (linked('transfer')) effects.push('traspaso');
  if (row.installment !== null) effects.push('cuota');
  if (!row.manual) effects.push('extracto');
  return effects;
}

/**
 * El importe solo se cambia en un movimiento a mano del que no depende nada: sus partes, sus
 * devoluciones, lo compartido, el traspaso o la cuota cuadran con el importe que tiene.
 */
export function canChangeAmount(
  row: Pick<
    TransactionRow,
    'manual' | 'splits' | 'links' | 'shared' | 'reimbursement' | 'transfer' | 'installment'
  >,
): boolean {
  return (
    row.manual &&
    row.splits.length === 0 &&
    row.links.length === 0 &&
    !row.shared &&
    !row.reimbursement &&
    !row.transfer &&
    row.installment === null
  );
}
