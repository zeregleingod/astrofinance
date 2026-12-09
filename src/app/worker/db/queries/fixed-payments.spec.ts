import sqlite3InitModule, { type Database, type Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import { migrate } from '../migrate';
import { MIGRATIONS } from '../migrations';
import { wrapDatabase, type SqlDb } from '../sql-db';
import { fixedPayments, loans, resolveSuggestion, suggestionAnswerParam } from './fixed-payments';

describe('pagos fijos y financiaciones de una cuenta', () => {
  let sqlite3: Sqlite3Static;
  let raw: Database;
  let db: SqlDb;

  beforeAll(async () => {
    sqlite3 = await sqlite3InitModule();
  });

  beforeEach(() => {
    raw = new sqlite3.oo1.DB(':memory:');
    db = wrapDatabase(raw);
    db.run('PRAGMA foreign_keys = ON');
    migrate(db, MIGRATIONS);
    db.run(`INSERT INTO accounts (id, name, kind) VALUES (1, 'Cuenta', 'corriente'),
                                                         (2, 'Otra', 'corriente')`);
    db.run(`INSERT INTO people (id, name) VALUES (1, 'Alex')`);
  });

  afterEach(() => raw.close());

  let nextTx = 1;
  const tx = (account: number, date: string, cents: number) => {
    const id = nextTx++;
    db.run(
      `INSERT INTO transactions (id, account_id, op_date, amount_cents, description,
         category_source, origin) VALUES (?, ?, ?, ?, 'CARGO', 'ninguna', 'manual')`,
      [id, account, date, cents],
    );
    return id;
  };
  const series = (
    id: number,
    name: string,
    status: string,
    account: number | null,
    kind = 'suscripcion',
  ) =>
    db.run(
      `INSERT INTO recurring_series (id, name, source, status, merchant_key, account_id,
         expected_amount_cents, frequency, anchor_date, kind)
       VALUES (?, ?, 'detectada', ?, ?, ?, -1399, 'mensual', '2026-01-15', ?)`,
      [id, name, status, name.toUpperCase(), account, kind],
    );
  const occurrence = (seriesId: number, tx: number, due: string) =>
    db.run(
      `INSERT INTO recurring_occurrences (series_id, due_date, status, transaction_id)
       VALUES (?, ?, 'cumplida', ?)`,
      [seriesId, due, tx],
    );

  it('lee las series de la cuenta con sus cobros en positivo, sin las descartadas', () => {
    series(1, 'Streaming', 'confirmada', 1);
    occurrence(1, tx(1, '2026-02-15', -1399), '2026-02-15');
    occurrence(1, tx(1, '2026-01-15', -1299), '2026-01-15');
    series(2, 'Descartada', 'descartada', 1);
    series(3, 'De la otra cuenta', 'confirmada', 2);
    // Sin cuenta asignada: es de la cuenta de sus cobros.
    series(4, 'Gimnasio', 'confirmada', null, 'recibo');
    occurrence(4, tx(1, '2026-01-02', -3990), '2026-01-02');

    expect(fixedPayments(db, 1)).toEqual([
      {
        id: 4,
        name: 'Gimnasio',
        kind: 'recibo',
        status: 'confirmada',
        frequency: 'mensual',
        anchorDate: '2026-01-15',
        endDate: null,
        expectedCents: 1399,
        charges: [{ date: '2026-01-02', cents: 3990 }],
      },
      {
        id: 1,
        name: 'Streaming',
        kind: 'suscripcion',
        status: 'confirmada',
        frequency: 'mensual',
        anchorDate: '2026-01-15',
        endDate: null,
        expectedCents: 1399,
        charges: [
          { date: '2026-01-15', cents: 1299 },
          { date: '2026-02-15', cents: 1399 },
        ],
      },
    ]);
    expect(fixedPayments(db, 2).map((s) => s.name)).toEqual(['De la otra cuenta']);
  });

  it('lee las financiaciones de la cuenta con sus cuotas guardadas y con quién se comparten', () => {
    db.run(
      `INSERT INTO loans (id, name, kind, lender, account_id, installment_cents,
         installments_total, first_due_date, shared_person_id, shared_cents)
       VALUES (1, 'Sofá', 'financiacion', 'Financiera', 1, 11192, 24, '2025-01-05', 1, 5596),
              (2, 'Coche', 'prestamo', NULL, 2, 20000, 60, '2024-01-05', NULL, NULL)`,
    );
    const paid = tx(1, '2026-01-05', -11192);
    db.run(
      `INSERT INTO loan_installments (loan_id, number, due_date, amount_cents, transaction_id)
       VALUES (1, 13, '2026-01-05', 11192, ?), (1, 14, '2026-02-05', 11192, NULL)`,
      [paid],
    );

    expect(loans(db, 1)).toEqual([
      {
        id: 1,
        name: 'Sofá',
        kind: 'financiacion',
        lender: 'Financiera',
        status: 'activo',
        installmentCents: 11192,
        installmentsTotal: 24,
        firstDueDate: '2025-01-05',
        sharedCents: 5596,
        sharedWith: 'Alex',
        installments: [
          { number: 13, dueDate: '2026-01-05', cents: 11192, paid: true },
          { number: 14, dueDate: '2026-02-05', cents: 11192, paid: false },
        ],
      },
    ]);
    expect(loans(db, 2).map((l) => l.name)).toEqual(['Coche']);
  });

  it('acepta o descarta una sugerencia, y no toca las que ya no lo son', () => {
    series(1, 'Nube', 'sugerida', 1);
    series(2, 'Revista', 'sugerida', 1);
    series(3, 'Gimnasio', 'finalizada', 1);
    resolveSuggestion(db, { id: 1, accept: true });
    resolveSuggestion(db, { id: 2, accept: false });
    resolveSuggestion(db, { id: 3, accept: true });
    expect(db.rows('SELECT name, status FROM recurring_series ORDER BY id')).toEqual([
      { name: 'Nube', status: 'confirmada' },
      { name: 'Revista', status: 'descartada' },
      { name: 'Gimnasio', status: 'finalizada' },
    ]);
  });

  it('comprueba la respuesta a una sugerencia', () => {
    expect(suggestionAnswerParam({ id: 3, accept: false })).toEqual({ id: 3, accept: false });
    expect(() => suggestionAnswerParam({ id: 0, accept: true })).toThrowError(RangeError);
    expect(() => suggestionAnswerParam({ id: 1, accept: 'sí' })).toThrowError(RangeError);
    expect(() => suggestionAnswerParam(null)).toThrowError(RangeError);
  });
});
