import sqlite3InitModule, { type Database, type Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import { migrate } from '../migrate';
import { MIGRATIONS } from '../migrations';
import { wrapDatabase, type SqlDb } from '../sql-db';
import {
  LEDGER_CATEGORIES_KEY,
  ledgerCategories,
  ledgerCategoriesParam,
  saveLedgerCategories,
} from './ledger';

describe('categorías de los bloques del libro', () => {
  let sqlite3: Sqlite3Static;
  let raw: Database;
  let db: SqlDb;

  beforeAll(async () => {
    sqlite3 = await sqlite3InitModule();
  });

  beforeEach(() => {
    raw = new sqlite3.oo1.DB(':memory:');
    db = wrapDatabase(raw);
    migrate(db, MIGRATIONS);
  });

  afterEach(() => raw.close());

  it('sin nada guardado no recuerda ninguna', () => {
    expect(ledgerCategories(db)).toEqual({});
  });

  it('recuerda, cambia y olvida bloques sin tocar los demás', () => {
    saveLedgerCategories(db, { 'VARIABLES › Hogar': 4, 'VARIABLES › Oci': 5 });
    saveLedgerCategories(db, {
      'VARIABLES › Hogar': 6,
      'VARIABLES › Oci': null,
      'ESTALVI › Goin': 7,
    });
    expect(ledgerCategories(db)).toEqual({ 'VARIABLES › Hogar': 6, 'ESTALVI › Goin': 7 });
  });

  it('ignora un valor guardado dañado', () => {
    const store = (value: string) =>
      db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [
        LEDGER_CATEGORIES_KEY,
        value,
      ]);
    store('no es JSON');
    expect(ledgerCategories(db)).toEqual({});
    store('[1, 2]');
    expect(ledgerCategories(db)).toEqual({});
    store('{"Hogar": 3, "Roto": "x", "Nulo": null}');
    expect(ledgerCategories(db)).toEqual({ Hogar: 3 });
  });

  it('valida los parámetros que llegan de otro hilo', () => {
    expect(ledgerCategoriesParam({ categories: { Hogar: 3, Oci: null } })).toEqual({
      Hogar: 3,
      Oci: null,
    });
    expect(() => ledgerCategoriesParam(undefined)).toThrow(RangeError);
    expect(() => ledgerCategoriesParam({ categories: [] })).toThrow(RangeError);
    expect(() => ledgerCategoriesParam({ categories: { Hogar: 0 } })).toThrow(RangeError);
    expect(() => ledgerCategoriesParam({ categories: { ' ': 3 } })).toThrow(RangeError);
    const many = Object.fromEntries(Array.from({ length: 501 }, (_, i) => [`b${i}`, 1]));
    expect(() => ledgerCategoriesParam({ categories: many })).toThrow(RangeError);
  });
});
