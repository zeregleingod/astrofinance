import sqlite3InitModule, { type Database, type Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import { migrate } from '../migrate';
import { wrapDatabase, type SqlDb } from '../sql-db';
import { MIGRATIONS } from './index';

describe('migración 011: tipo de pago fijo', () => {
  let sqlite3: Sqlite3Static;
  let raw: Database;
  let db: SqlDb;

  beforeAll(async () => {
    sqlite3 = await sqlite3InitModule();
  });

  beforeEach(() => {
    raw = new sqlite3.oo1.DB(':memory:');
    db = wrapDatabase(raw);
    migrate(db, MIGRATIONS.slice(0, 10));
  });

  afterEach(() => raw.close());

  const series = (name: string, source: string) =>
    db.run(
      `INSERT INTO recurring_series (name, source, status, merchant_key, frequency, anchor_date)
       VALUES (?, ?, 'confirmada', ?, 'mensual', '2026-01-01')`,
      [name, source, source === 'detectada' ? name.toUpperCase() : null],
    );

  it('los previstos dados de alta a mano pasan a recibos; los detectados, a suscripciones', () => {
    series('IBI', 'manual');
    series('Gimnasio', 'detectada');
    migrate(db, MIGRATIONS);
    expect(db.rows('SELECT name, kind FROM recurring_series ORDER BY name')).toEqual([
      { name: 'Gimnasio', kind: 'suscripcion' },
      { name: 'IBI', kind: 'recibo' },
    ]);
  });

  it('no admite otros tipos', () => {
    migrate(db, MIGRATIONS);
    expect(() =>
      db.run(
        `INSERT INTO recurring_series (name, source, status, frequency, anchor_date, kind)
         VALUES ('X', 'manual', 'confirmada', 'mensual', '2026-01-01', 'otro')`,
      ),
    ).toThrow();
  });
});
