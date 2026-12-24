import type { SplitRow, TransactionLink } from '../reports/transaction-row';
import { canChangeAmount, removalEffects } from './transaction-removal';

const link = (kind: TransactionLink['kind']): TransactionLink => ({
  kind,
  transactionId: 2,
  date: '2026-12-01',
  description: 'Otro',
  accountName: 'Cuenta',
  amountCents: 100,
});
const split: SplitRow = {
  id: 1,
  description: 'Parte',
  amountCents: -10,
  categoryId: null,
  categoryName: null,
  subcategoryName: null,
  categoryColor: null,
  shared: false,
  refundsTo: [],
};
const plain = {
  manual: true,
  splits: [],
  links: [],
  shared: false,
  reimbursement: false,
  transfer: false,
  installment: null,
};

describe('lo que pasa al borrar un movimiento', () => {
  it('uno a mano y suelto no afecta a nada más', () => {
    expect(removalEffects(plain)).toEqual([]);
  });

  it('dice qué se borra con él, qué se desvincula y qué vuelve a estar pendiente', () => {
    expect(
      removalEffects({
        manual: false,
        splits: [split],
        links: [link('refundedBy'), link('refundedBy'), link('refunds'), link('transfer')],
        installment: '3/24',
      }),
    ).toEqual(['submovimientos', 'devuelto', 'devuelve', 'traspaso', 'cuota', 'extracto']);
  });
});

describe('cambiar el importe', () => {
  it('solo en uno a mano', () => {
    expect(canChangeAmount(plain)).toBe(true);
    expect(canChangeAmount({ ...plain, manual: false })).toBe(false);
  });

  it.each([
    { splits: [split] },
    { links: [link('transfer')] },
    { shared: true },
    { reimbursement: true },
    { transfer: true },
    { installment: '1/3' },
  ])('no si algo cuadra con su importe: %o', (extra) => {
    expect(canChangeAmount({ ...plain, ...extra })).toBe(false);
  });
});
