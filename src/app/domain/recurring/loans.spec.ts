import { describeLoan, groupLoans, loanSchedule, loanTimeline, type LoanRow } from './loans';

function loan(overrides: Partial<LoanRow> = {}): LoanRow {
  return {
    id: 1,
    name: 'Portátil',
    kind: 'financiacion',
    lender: 'Tienda Demo',
    status: 'activo',
    installmentCents: 7492,
    installmentsTotal: 12,
    firstDueDate: '2026-10-10',
    sharedCents: null,
    sharedWith: null,
    installments: [
      { number: 1, dueDate: '2026-10-10', cents: 7492, paid: true },
      { number: 2, dueDate: '2026-11-10', cents: 7492, paid: true },
    ],
    ...overrides,
  };
}

describe('financiaciones', () => {
  it('deduce el cuadro completo de la cuota y la fecha de la primera', () => {
    const schedule = loanSchedule(loan());
    expect(schedule).toHaveLength(12);
    expect(schedule[2]).toEqual({
      number: 3,
      dueDate: '2026-12-10',
      cents: 7492,
      mineCents: 7492,
      paid: false,
    });
    expect(schedule.at(-1)?.dueDate).toBe('2027-09-10');
  });

  it('da por pagadas las cuotas anteriores a la última con movimiento', () => {
    const row = loan({
      installmentsTotal: 300,
      firstDueDate: '2021-05-01',
      installments: [{ number: 57, dueDate: '2026-01-01', cents: 41236, paid: true }],
    });
    expect(describeLoan(row).paidCount).toBe(57);
  });

  it('una cuota guardada sin pagar sigue pendiente aunque haya otras pagadas después', () => {
    const row = loan({
      installments: [
        { number: 1, dueDate: '2026-10-10', cents: 7492, paid: true },
        { number: 2, dueDate: '2026-11-10', cents: 7492, paid: false },
        { number: 3, dueDate: '2026-12-10', cents: 7492, paid: true },
      ],
    });
    const l = describeLoan(row);
    expect(l.schedule.slice(0, 4).map((i) => i.paid)).toEqual([true, false, true, false]);
    expect(l.next?.number).toBe(2);
  });

  it('respeta el importe y la fecha de una cuota guardada distinta', () => {
    const schedule = loanSchedule(
      loan({ installments: [{ number: 1, dueDate: '2026-10-15', cents: 8000, paid: true }] }),
    );
    expect(schedule[0]).toMatchObject({ dueDate: '2026-10-15', cents: 8000 });
    expect(schedule[1]).toMatchObject({ dueDate: '2026-11-10', cents: 7492, paid: false });
  });

  it('resume lo pagado, lo pendiente, la próxima cuota y el fin', () => {
    const l = describeLoan(loan());
    expect(l.paidCount).toBe(2);
    expect(l.paidCents).toBe(2 * 7492);
    expect(l.pendingCents).toBe(10 * 7492);
    expect(l.next?.number).toBe(3);
    expect(l.endDate).toBe('2027-09-10');
    expect(l.active).toBe(true);
  });

  it('separa la parte que paga otra persona', () => {
    const l = describeLoan(loan({ sharedCents: 2000, sharedWith: 'Alex' }));
    expect(l.next?.mineCents).toBe(5492);
    expect(l.pendingMineCents).toBe(10 * 5492);
  });

  it('una terminada tiene todas las cuotas pagadas y no está activa', () => {
    const l = describeLoan(loan({ status: 'terminado', installments: [] }));
    expect(l.paidCount).toBe(12);
    expect(l.next).toBeNull();
    expect(l.active).toBe(false);
  });

  it('agrupa las activas por la que termina antes y suma sus cuotas y lo pendiente', () => {
    const groups = groupLoans([
      loan({ id: 1, name: 'Portátil' }),
      loan({
        id: 2,
        name: 'Móvil',
        installmentCents: 2500,
        installmentsTotal: 3,
        firstDueDate: '2026-11-20',
        sharedCents: 1000,
        sharedWith: 'Alex',
        installments: [{ number: 1, dueDate: '2026-11-20', cents: 2500, paid: true }],
      }),
      loan({
        id: 3,
        name: 'Sofá',
        installmentsTotal: 2,
        firstDueDate: '2026-01-05',
        installments: [
          { number: 1, dueDate: '2026-01-05', cents: 7492, paid: true },
          { number: 2, dueDate: '2026-02-05', cents: 7492, paid: true },
        ],
      }),
    ]);
    expect(groups.active.map((l) => l.row.name)).toEqual(['Móvil', 'Portátil']);
    expect(groups.ended.map((l) => l.row.name)).toEqual(['Sofá']);
    expect(groups.monthlyCents).toBe(7492 + 2500);
    expect(groups.monthlyMineCents).toBe(7492 + 1500);
    expect(groups.pendingCents).toBe(10 * 7492 + 2 * 2500);
    expect(groups.pendingMineCents).toBe(10 * 7492 + 2 * 1500);
  });

  it('pone las cuotas de cada mes en una línea de tiempo, pagadas o no', () => {
    const timeline = loanTimeline([describeLoan(loan())], '2026-09', 4);
    expect(timeline.periods).toEqual(['2026-09', '2026-10', '2026-11', '2026-12']);
    const [row] = timeline.rows;
    expect(row?.cells).toEqual([
      null,
      { number: 1, cents: 7492, mineCents: 7492, paid: true },
      { number: 2, cents: 7492, mineCents: 7492, paid: true },
      { number: 3, cents: 7492, mineCents: 7492, paid: false },
    ]);
  });

  it('deja fuera de la línea de tiempo las que no tienen cuotas en esos meses', () => {
    expect(loanTimeline([describeLoan(loan())], '2030-01', 12).rows).toEqual([]);
  });
});
