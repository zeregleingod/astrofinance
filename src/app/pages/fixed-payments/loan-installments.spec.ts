import type { PaymentCandidate } from '@domain/recurring/installment-match';
import {
  decisions,
  linkedHere,
  mergeRows,
  pastDues,
  rowCounts,
  storedRows,
  type InstallmentRow,
} from './loan-installments';

const tx = (id: number): PaymentCandidate => ({
  id,
  date: '2026-07-06',
  concept: 'CARGO',
  cents: 4550,
  takenBy: null,
});

describe('cuotas vencidas del alta de una financiación', () => {
  const dues = pastDues(['2026-10-05', '2026-11-05', '2026-12-09', '2027-01-05'], '2026-12-09');

  it('son las de hoy o antes', () => {
    expect(dues.map((d) => d.number)).toEqual([1, 2, 3]);
  });

  it('al editar, lo guardado manda y lo anterior a la última pagada está pagado', () => {
    const known = storedRows(dues, [
      { number: 2, transaction: tx(7), paidOffBook: false },
      { number: 3, transaction: null, paidOffBook: false },
    ]);
    expect(known.map((r) => r?.status ?? null)).toEqual(['offBook', 'chosen', 'pending']);
    expect(storedRows(dues, []).every((r) => r === null)).toBe(true);
  });

  it('lo que no se sabe se completa con lo que propone el worker', () => {
    const rows = mergeRows(
      [null, { number: 2, dueDate: '2026-11-05', status: 'pending', candidate: null }, null],
      [
        { number: 1, dueDate: '2026-10-05', status: 'found', candidate: tx(1) },
        { number: 2, dueDate: '2026-11-05', status: 'found', candidate: tx(2) },
      ],
      dues,
    );
    expect(rows.map((r) => [r.status, r.candidate?.id ?? null])).toEqual([
      ['found', 1],
      ['pending', null],
      ['missing', null],
    ]);
  });

  it('se guarda el movimiento de las encontradas y elegidas; lo dudoso queda pendiente', () => {
    const rows: InstallmentRow[] = [
      { number: 1, dueDate: '2026-07-05', status: 'found', candidate: tx(1) },
      { number: 2, dueDate: '2026-08-05', status: 'chosen', candidate: tx(2) },
      { number: 3, dueDate: '2026-09-05', status: 'maybe', candidate: tx(3) },
      { number: 4, dueDate: '2026-10-05', status: 'offBook', candidate: null },
      { number: 5, dueDate: '2026-11-05', status: 'missing', candidate: null },
    ];
    expect(decisions(rows)).toEqual([
      { number: 1, transactionId: 1, paidOffBook: false },
      { number: 2, transactionId: 2, paidOffBook: false },
      { number: 3, transactionId: null, paidOffBook: false },
      { number: 4, transactionId: null, paidOffBook: true },
      { number: 5, transactionId: null, paidOffBook: false },
    ]);
    expect(rowCounts(rows)).toEqual({ ready: 3, maybe: 1, missing: 1 });
    expect([...linkedHere(rows)]).toEqual([
      [1, 1],
      [2, 2],
    ]);
  });
});
