import {
  chargesByMonth,
  describeFixedPayment,
  groupFixedPayments,
  lastPriceChange,
  monthlyCents,
  nextDate,
  type FixedPaymentRow,
} from './fixed-payments';

const TODAY = '2026-12-09';

function series(overrides: Partial<FixedPaymentRow> = {}): FixedPaymentRow {
  return {
    id: 1,
    name: 'Streaming',
    kind: 'suscripcion',
    status: 'confirmada',
    frequency: 'mensual',
    anchorDate: '2026-07-15',
    endDate: null,
    expectedCents: 1399,
    charges: [
      { date: '2026-08-15', cents: 1299 },
      { date: '2026-09-15', cents: 1399 },
      { date: '2026-10-15', cents: 1399 },
      { date: '2026-11-15', cents: 1399 },
    ],
    ...overrides,
  };
}

describe('pagos fijos', () => {
  it('calcula la siguiente fecha según la frecuencia', () => {
    expect(nextDate('2026-01-31', 'mensual')).toBe('2026-02-28');
    expect(nextDate('2026-01-10', 'trimestral')).toBe('2026-04-10');
    expect(nextDate('2026-07-15', 'anual')).toBe('2027-07-15');
    expect(nextDate('2026-12-28', 'semanal')).toBe('2027-01-04');
    expect(nextDate('2026-12-28', 'unica')).toBeNull();
  });

  it('pasa cada frecuencia a su coste medio al mes', () => {
    expect(monthlyCents(1200, 'mensual')).toBe(1200);
    expect(monthlyCents(32050, 'anual')).toBe(2671);
    expect(monthlyCents(1000, 'semanal')).toBe(4333);
    expect(monthlyCents(3000, 'trimestral')).toBe(1000);
    expect(monthlyCents(5000, 'unica')).toBe(0);
  });

  it('encuentra el último cambio de precio, sea subida o bajada', () => {
    expect(lastPriceChange(series().charges)).toEqual({
      fromCents: 1299,
      toCents: 1399,
      date: '2026-09-15',
    });
    expect(
      lastPriceChange([
        { date: '2026-01-08', cents: 1990 },
        { date: '2026-02-08', cents: 1590 },
      ]),
    ).toEqual({ fromCents: 1990, toCents: 1590, date: '2026-02-08' });
    expect(lastPriceChange([{ date: '2026-01-08', cents: 1990 }])).toBeNull();
  });

  it('describe una suscripción: precio, próximo cobro y lo pagado en el año', () => {
    const p = describeFixedPayment(series(), TODAY);
    expect(p.currentCents).toBe(1399);
    expect(p.perMonthCents).toBe(1399);
    expect(p.since).toBe('2026-08-15');
    expect(p.next).toBe('2026-12-15');
    expect(p.yearCents).toBe(1299 + 3 * 1399);
    expect(p.recentChange).toEqual(p.lastChange);
  });

  it('solo marca como reciente un cambio de los últimos trece meses', () => {
    const old = series({
      charges: [
        { date: '2025-01-15', cents: 1299 },
        { date: '2025-02-15', cents: 1399 },
        { date: '2026-11-15', cents: 1399 },
      ],
    });
    const p = describeFixedPayment(old, TODAY);
    expect(p.lastChange?.date).toBe('2025-02-15');
    expect(p.recentChange).toBeNull();
  });

  it('sin cobros usa lo esperado y la primera fecha de la serie que no haya pasado', () => {
    const p = describeFixedPayment(
      series({ frequency: 'anual', anchorDate: '2024-07-15', expectedCents: 32050, charges: [] }),
      TODAY,
    );
    expect(p.currentCents).toBe(32050);
    expect(p.next).toBe('2027-07-15');
    expect(p.since).toBeNull();
  });

  it('una finalizada no tiene próximo cobro ni cuesta nada al mes', () => {
    const p = describeFixedPayment(series({ status: 'finalizada' }), TODAY);
    expect(p.next).toBeNull();
    expect(p.perMonthCents).toBe(0);
  });

  it('no prevé cobros después de la fecha de fin', () => {
    const p = describeFixedPayment(series({ endDate: '2026-12-01' }), TODAY);
    expect(p.next).toBeNull();
  });

  it('suma lo pagado cada mes del año', () => {
    const months = chargesByMonth(series(), 2026);
    expect(months[7]).toBe(1299);
    expect(months[10]).toBe(1399);
    expect(months[0]).toBe(0);
    expect(chargesByMonth(series(), 2025).every((v) => v === 0)).toBe(true);
  });

  it('reparte suscripciones, recibos, sugerencias y finalizadas, y los cambios del año', () => {
    const groups = groupFixedPayments(
      [
        series({ id: 1, name: 'Streaming' }),
        series({
          id: 2,
          name: 'Gimnasio',
          charges: [{ date: '2026-11-02', cents: 3990 }],
        }),
        series({
          id: 3,
          name: 'IBI',
          kind: 'recibo',
          frequency: 'anual',
          charges: [{ date: '2026-07-15', cents: 32050 }],
        }),
        series({ id: 4, name: 'Nube', status: 'sugerida', charges: [] }),
        series({ id: 5, name: 'Revista', status: 'finalizada' }),
      ],
      TODAY,
    );
    expect(groups.subscriptions.map((p) => p.row.name)).toEqual(['Gimnasio', 'Streaming']);
    expect(groups.bills.map((p) => p.row.name)).toEqual(['IBI']);
    expect(groups.suggestions.map((p) => p.row.name)).toEqual(['Nube']);
    expect(groups.ended.map((p) => p.row.name)).toEqual(['Revista']);
    expect(groups.changesThisYear.map((p) => p.row.name)).toEqual(['Streaming']);
    expect(groups.perMonthCents).toBe(3990 + 1399 + 2671);
  });
});
