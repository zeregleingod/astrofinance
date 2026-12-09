import {
  matchInstallments,
  rankCandidates,
  type InstallmentDue,
  type PaymentCandidate,
  type TakenBy,
} from './installment-match';

const dues: InstallmentDue[] = [
  { number: 1, dueDate: '2026-07-05' },
  { number: 2, dueDate: '2026-08-05' },
  { number: 3, dueDate: '2026-09-05' },
  { number: 4, dueDate: '2026-10-05' },
  { number: 5, dueDate: '2026-11-05' },
];

const tx = (
  id: number,
  date: string,
  concept: string,
  cents = 4550,
  takenBy: TakenBy | null = null,
): PaymentCandidate => ({ id, date, concept, cents, takenBy });

describe('matchInstallments', () => {
  const candidates = [
    tx(1, '2026-07-06', 'ELECTROHOGAR FINANCIA 01/10'),
    tx(2, '2026-08-05', 'ELECTROHOGAR FINANCIA 02/10'),
    tx(6, '2026-09-12', 'RECIBO ELECTROHOGAR'),
    tx(4, '2026-09-06', 'GASOLINERA DEMO', 5000),
    tx(9, '2026-10-06', 'ELECTROHOGAR FINANCIA 04/10'),
    tx(10, '2026-11-04', 'MERCADO DEMO'),
  ];

  it('encuentra el cargo del mismo importe cerca de cada cuota con un concepto que se repite', () => {
    const result = matchInstallments(dues, candidates, 4550, []);
    expect(result.map((m) => [m.number, m.status, m.candidate?.id ?? null])).toEqual([
      [1, 'found', 1],
      [2, 'found', 2],
      // El del 12 de septiembre se pasa de los 5 días; la gasolinera no es del importe.
      [3, 'missing', null],
      [4, 'found', 9],
      // Mismo importe y fecha, pero con un concepto que no sale en las otras: hay que confirmarlo.
      [5, 'maybe', 10],
    ]);
  });

  it('el nombre o la entidad también hacen fiable un concepto', () => {
    const [only] = matchInstallments(
      [{ number: 1, dueDate: '2026-11-05' }],
      [tx(10, '2026-11-04', 'MERCADO DEMO')],
      4550,
      ['Mercado de muebles', null],
    );
    expect(only?.status).toBe('found');
  });

  it('no usa un movimiento ya enlazado ni el mismo para dos cuotas', () => {
    const result = matchInstallments(
      dues.slice(0, 2),
      [
        tx(1, '2026-07-06', 'TIENDA DEMO', 4550, {
          kind: 'loan',
          name: 'Móvil',
          number: 1,
          total: 24,
        }),
        tx(2, '2026-08-01', 'TIENDA DEMO'),
      ],
      4550,
      [],
    );
    expect(result.map((m) => m.candidate?.id ?? null)).toEqual([null, 2]);
  });

  it('de dos cargos posibles se queda con el más cercano a la fecha', () => {
    const [only] = matchInstallments(
      [{ number: 1, dueDate: '2026-07-05' }],
      [tx(1, '2026-07-01', 'TIENDA DEMO'), tx(2, '2026-07-06', 'TIENDA DEMO')],
      4550,
      ['Tienda'],
    );
    expect(only?.candidate?.id).toBe(2);
  });
});

describe('rankCandidates', () => {
  it('primero el importe exacto y luego lo más cercano a la fecha', () => {
    const ranked = rankCandidates(
      [
        tx(1, '2026-09-25', 'A'),
        tx(2, '2026-09-12', 'B'),
        tx(3, '2026-09-06', 'C', 5000),
        tx(4, '2026-09-05', 'D', 4500),
      ],
      '2026-09-05',
      4550,
    );
    expect(ranked.map((c) => c.id)).toEqual([2, 1, 4, 3]);
  });
});
