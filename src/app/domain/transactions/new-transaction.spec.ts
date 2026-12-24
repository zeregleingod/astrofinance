import {
  movementKind,
  newTransactionErrors,
  signedCents,
  type NewTransaction,
} from './new-transaction';

const movement = (extra: Partial<NewTransaction> = {}): NewTransaction => ({
  accountId: 1,
  date: '2026-12-24',
  amountCents: -120,
  description: 'Café',
  categoryId: null,
  categorySource: 'ninguna',
  ruleId: null,
  note: null,
  ...extra,
});

describe('importe de un movimiento a mano', () => {
  it.each([
    ['gasto', '12,50', -1250],
    ['gasto', '-12,50', -1250],
    ['ingreso', '1.200', 120000],
    ['ingreso', '-5', null],
    ['gasto', '0', null],
    ['gasto', '', null],
    ['ingreso', 'doce', null],
  ] as const)('%s «%s» → %s', (kind, text, cents) => {
    expect(signedCents(kind, text)).toBe(cents);
  });

  it('el signo dice si es un gasto o un ingreso', () => {
    expect(movementKind(-1)).toBe('gasto');
    expect(movementKind(1)).toBe('ingreso');
  });
});

describe('validación de un movimiento a mano', () => {
  it('admite uno completo, con categoría elegida o propuesta', () => {
    expect(newTransactionErrors(movement())).toEqual([]);
    expect(newTransactionErrors(movement({ categoryId: 3, categorySource: 'manual' }))).toEqual([]);
    expect(
      newTransactionErrors(movement({ categoryId: 3, categorySource: 'regla', ruleId: 1 })),
    ).toEqual([]);
  });

  it.each([
    ['date', { date: '2026-02-30' }],
    ['amount', { amountCents: 0 }],
    ['amount', { amountCents: 1.5 }],
    ['description', { description: '  ' }],
    ['description', { description: 'x'.repeat(501) }],
    ['category', { categoryId: 3 }],
    ['category', { categorySource: 'manual' }],
    ['category', { categoryId: 3, categorySource: 'manual', ruleId: 1 }],
    ['note', { note: 'x'.repeat(501) }],
  ] as const)('rechaza %s: %o', (field, extra) => {
    expect(newTransactionErrors(movement(extra))).toEqual([field]);
  });
});
