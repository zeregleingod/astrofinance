import sqlite3InitModule, { type Database, type Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import { migrate } from '../migrate';
import { wrapDatabase, type SqlDb } from '../sql-db';
import { MIGRATIONS } from './index';

describe('migración 012: cuotas pagadas sin movimiento', () => {
  let sqlite3: Sqlite3Static;
  let raw: Database;
  let db: SqlDb;

  beforeAll(async () => {
    sqlite3 = await sqlite3InitModule();
  });

  beforeEach(() => {
    raw = new sqlite3.oo1.DB(':memory:');
    db = wrapDatabase(raw);
    migrate(db, MIGRATIONS.slice(0, 11));
    db.run(
      `INSERT INTO loans (id, name, kind, installment_cents, installments_total, first_due_date)
       VALUES (1, 'Lavadora', 'financiacion', 4550, 10, '2026-07-05')`,
    );
    db.run(
      `INSERT INTO loan_installments (loan_id, number, due_date, amount_cents)
       VALUES (1, 1, '2026-07-05', 4550)`,
    );
  });

  afterEach(() => raw.close());

  it('las cuotas que ya había no se dan por pagadas sin movimiento', () => {
    migrate(db, MIGRATIONS);
    expect(db.value('SELECT paid_off_book FROM loan_installments')).toBe(0);
    db.run('UPDATE loan_installments SET paid_off_book = 1');
    expect(db.value('SELECT paid_off_book FROM loan_installments')).toBe(1);
    expect(() => db.run('UPDATE loan_installments SET paid_off_book = 2')).toThrow();
  });
});
