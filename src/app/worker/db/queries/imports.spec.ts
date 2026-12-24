import sqlite3InitModule, { type Database, type Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import { parseStatement } from '@domain/imports/bank-profiles';
import type { ImportBatchInput } from '@domain/imports/import-batch';
import { createDraft, draftToBatch, editDraft } from '@domain/imports/import-draft';
import { prepareImport } from '@domain/imports/imported-statement';
import { parseLedger } from '@domain/imports/ledger/ledger';
import {
  createLedgerDraft,
  editLedgerDraft,
  ledgerDraftToBatch,
} from '@domain/imports/ledger/ledger-draft';
import { prepareLedger } from '@domain/imports/ledger/ledger-file';
import { SABADELL_ROWS, sabadellSheet } from '../../../../testing/sabadell-sheet';
import { migrate } from '../migrate';
import { MIGRATIONS } from '../migrations';
import { categoryTemplateStatements } from '../seeds/category-template';
import { wrapDatabase, type SqlDb } from '../sql-db';
import {
  batchIdParam,
  categoryOptions,
  commitImport,
  existingDedupeHashes,
  hashesParam,
  importBatchParam,
  importUndoPreview,
  listImports,
  manualMovements,
  undoImport,
} from './imports';
import { createAccount } from './accounts';
import { listPeriods, monthTransactions } from './reports';
import { createRule, deleteRule } from './rules';
import { createTransaction } from './transactions';

describe('consultas de importación', () => {
  let sqlite3: Sqlite3Static;
  let raw: Database;
  let db: SqlDb;

  const statement = prepareImport(parseStatement(sabadellSheet()), {
    name: 'enero.xls',
    sha256: 'c'.repeat(64),
  });
  /** La cuenta a la que se suben los extractos (ADR-0035), creada antes de importar. */
  let accountId: number;
  const batch = (existing: readonly string[] = []): ImportBatchInput =>
    draftToBatch(statement, createDraft(statement, new Set(existing)), accountId);
  const count = (table: string) => Number(db.value(`SELECT count(*) FROM ${table}`));

  beforeAll(async () => {
    sqlite3 = await sqlite3InitModule();
  });

  beforeEach(() => {
    raw = new sqlite3.oo1.DB(':memory:');
    db = wrapDatabase(raw);
    db.run('PRAGMA foreign_keys = ON');
    migrate(db, MIGRATIONS);
    for (const { sql, bind } of categoryTemplateStatements()) db.run(sql, bind);
    accountId = createAccount(db, { name: 'Cuenta nómina', institution: 'Banc Sabadell' });
  });

  afterEach(() => raw.close());

  it('guarda el lote en la cuenta elegida, que toma del extracto lo que no sabía', () => {
    const result = commitImport(db, batch());

    expect(result).toEqual({
      inserted: SABADELL_ROWS.length,
      duplicates: 0,
      accountName: 'Cuenta nómina',
      periods: ['2026-01'],
    });
    expect(db.rows('SELECT * FROM accounts')).toMatchObject([
      {
        id: accountId,
        name: 'Cuenta nómina',
        institution: 'Banc Sabadell',
        kind: 'corriente',
        iban_last4: '4321',
        opening_balance_cents: 100000,
        opening_date: '2026-01-02',
      },
    ]);
    expect(db.rows('SELECT * FROM import_batches')).toMatchObject([
      {
        account_id: accountId,
        bank_profile: 'sabadell',
        file_name: 'enero.xls',
        file_sha256: 'c'.repeat(64),
        date_from: '2026-01-01',
        date_to: '2026-01-31',
        rows_total: 8,
        rows_new: 8,
        rows_duplicate: 0,
        rows_error: 0,
        status: 'confirmado',
      },
    ]);
    expect(db.rows(`SELECT * FROM transactions WHERE description LIKE 'PRESTAMOS%'`)).toMatchObject(
      [
        {
          op_date: '2026-01-30',
          value_date: '2026-01-31',
          period: '2026-01',
          amount_cents: -55746,
          balance_after_cents: 230403,
          description: 'PRESTAMOS ADEUDO CUOTA N.0000000001 31/01/26',
          original_description: 'PRESTAMOS ADEUDO CUOTA N.0000000001 31/01/26',
          note: null,
          category_id: null,
          category_source: 'ninguna',
          origin: 'importado',
        },
      ],
    );
    expect(listPeriods(db, accountId)).toEqual(['2026-01']);
    expect(monthTransactions(db, '2026-01', null, accountId)).toHaveLength(8);
  });

  it('guarda lo editado en la revisión sin perder el concepto del banco', () => {
    const category = categoryOptions(db).find((option) => option.label.endsWith('Nómina'));
    let draft = createDraft(statement, new Set());
    draft = editDraft(draft, 2, {
      description: 'Nómina de enero',
      amountText: '1.900,00',
      note: 'Con atrasos',
      categoryId: category?.id ?? null,
    });
    draft = editDraft(draft, 0, { included: false });

    expect(commitImport(db, draftToBatch(statement, draft, accountId)).inserted).toBe(7);
    expect(
      db.rows(`SELECT * FROM transactions WHERE original_description LIKE 'NOMINA%'`),
    ).toMatchObject([
      {
        description: 'Nómina de enero',
        original_description: 'NOMINA DE EMPRESA DEMO SL',
        amount_cents: 190000,
        note: 'Con atrasos',
        category_id: category?.id,
        category_source: 'manual',
      },
    ]);
  });

  it('guarda la categoría propuesta con su origen: regla, sugerencia o del usuario', () => {
    const [luz, nomina, otra] = categoryOptions(db).map((option) => option.id);
    if (!luz || !nomina || !otra) throw new Error('Faltan categorías');
    const ruleId = createRule(db, { operator: 'contiene', pattern: 'LUZ', categoryId: luz });
    let draft = createDraft(statement, new Set(), [
      null,
      null,
      { source: 'sugerencia', categoryId: nomina },
      { source: 'sugerencia', categoryId: nomina },
      null,
      { source: 'regla', categoryId: luz, ruleId },
    ]);
    draft = editDraft(draft, 3, { categoryId: otra });

    commitImport(db, draftToBatch(statement, draft, accountId));

    const sources = db.rows(
      `SELECT original_description, category_id, category_source, rule_id FROM transactions
       WHERE category_id IS NOT NULL ORDER BY id`,
    );
    expect(sources).toEqual([
      {
        original_description: 'NOMINA DE EMPRESA DEMO SL',
        category_id: nomina,
        category_source: 'sugerencia',
        rule_id: null,
      },
      {
        original_description: 'COMPRA TARJ. 4000XXXXXXXX0001 CAFETERIA DEMO-BARCELONA',
        category_id: otra,
        category_source: 'manual',
        rule_id: null,
      },
      {
        original_description: 'ADEUDO RECIBO LUZ DEMO',
        category_id: luz,
        category_source: 'regla',
        rule_id: ruleId,
      },
    ]);
  });

  it('si la regla se borra durante la revisión, la categoría se guarda sin ella', () => {
    const luz = categoryOptions(db)[0]?.id ?? 0;
    const ruleId = createRule(db, { operator: 'contiene', pattern: 'LUZ', categoryId: luz });
    const draft = createDraft(statement, new Set(), [{ source: 'regla', categoryId: luz, ruleId }]);
    deleteRule(db, ruleId);

    expect(commitImport(db, draftToBatch(statement, draft, accountId)).inserted).toBe(8);
    expect(
      db.rows('SELECT category_source, rule_id FROM transactions WHERE category_id = ?', [luz]),
    ).toEqual([{ category_source: 'regla', rule_id: null }]);
  });

  it('guarda en la cuenta elegida aunque haya otras del mismo banco', () => {
    const other = createAccount(db, { name: 'Ahorro', institution: 'Banc Sabadell' });
    const result = commitImport(
      db,
      draftToBatch(statement, createDraft(statement, new Set()), other),
    );

    expect(result.accountName).toBe('Ahorro');
    expect(count('accounts')).toBe(2);
    expect(listPeriods(db, other)).toEqual(['2026-01']);
    expect(listPeriods(db, accountId)).toEqual([]);
  });

  it('no cambia el IBAN ni el saldo inicial que la cuenta ya tenía', () => {
    db.run(
      `UPDATE accounts SET iban_last4 = '9999', opening_balance_cents = 5, opening_date = '2025-12-01'
       WHERE id = ?`,
      [accountId],
    );
    commitImport(db, batch());
    expect(db.rows('SELECT iban_last4, opening_balance_cents, opening_date FROM accounts')).toEqual(
      [{ iban_last4: '9999', opening_balance_cents: 5, opening_date: '2025-12-01' }],
    );
  });

  it('no crea cuentas: si la elegida ya no existe, falla sin guardar nada', () => {
    expect(() => commitImport(db, { ...batch(), accountId: 999 })).toThrow(
      expect.objectContaining({ name: 'AccountError', message: 'cuenta-inexistente' }),
    );
    expect(count('accounts')).toBe(1);
    expect(count('transactions')).toBe(0);
    expect(count('import_batches')).toBe(0);
  });

  it('reimportar el mismo fichero no añade nada', () => {
    commitImport(db, batch());
    const hashes = statement.movements.map((m) => m.dedupeHash);

    expect(existingDedupeHashes(db, hashes).sort()).toEqual([...hashes].sort());
    expect(existingDedupeHashes(db, ['0'.repeat(64)])).toEqual([]);
    expect(existingDedupeHashes(db, [])).toEqual([]);

    // Aunque la pantalla no supiera que ya estaban guardados, no se duplican.
    expect(commitImport(db, batch())).toEqual({
      inserted: 0,
      duplicates: 8,
      accountName: 'Cuenta nómina',
      periods: [],
    });
    expect(commitImport(db, batch(hashes))).toMatchObject({ inserted: 0, duplicates: 8 });
    expect(count('transactions')).toBe(8);
    expect(count('import_batches')).toBe(1);
    expect(count('accounts')).toBe(1);
  });

  it('un extracto solapado solo añade lo nuevo, en la misma cuenta', () => {
    const first = prepareImport(parseStatement(sabadellSheet(SABADELL_ROWS.slice(3))), {
      name: 'quincena.xls',
      sha256: 'd'.repeat(64),
    });
    commitImport(db, draftToBatch(first, createDraft(first, new Set()), accountId));

    expect(commitImport(db, batch())).toMatchObject({ inserted: 3, duplicates: 5 });
    expect(count('transactions')).toBe(8);
    expect(count('accounts')).toBe(1);
    expect(
      db.rows('SELECT rows_total, rows_new, rows_duplicate FROM import_batches ORDER BY id'),
    ).toEqual([
      { rows_total: 5, rows_new: 5, rows_duplicate: 0 },
      { rows_total: 8, rows_new: 3, rows_duplicate: 5 },
    ]);
  });

  it('es todo o nada: si un movimiento falla la cuenta queda como estaba', () => {
    const good = batch();
    const broken = {
      ...good,
      rows: good.rows.map((row, i) =>
        i === 4 ? { ...row, categoryId: 999_999, categorySource: 'manual' as const } : row,
      ),
    };

    expect(() => commitImport(db, broken)).toThrow(/FOREIGN KEY/i);
    expect(count('transactions')).toBe(0);
    expect(count('import_batches')).toBe(0);
    expect(db.value('SELECT iban_last4 FROM accounts')).toBeNull();
  });

  it('el concepto original no se puede modificar después', () => {
    commitImport(db, batch());
    db.run(`UPDATE transactions SET description = 'Editado'`);
    expect(() => db.run(`UPDATE transactions SET original_description = 'Otro'`)).toThrow(
      /concepto original/,
    );
    expect(() => db.run('UPDATE transactions SET original_description = NULL')).toThrow(
      /concepto original/,
    );
  });

  it('el texto del banco se guarda como dato, no como SQL', () => {
    const evil = `'); DROP TABLE transactions; --`;
    const good = batch();
    const [first] = good.rows;
    commitImport(db, {
      ...good,
      fileName: evil,
      rows: first ? [{ ...first, description: evil, originalDescription: evil, note: evil }] : [],
    });

    expect(db.value('SELECT description FROM transactions')).toBe(evil);
    expect(db.value('SELECT file_name FROM import_batches')).toBe(evil);
  });

  it('lista las categorías asignables con su grupo', () => {
    const labels = categoryOptions(db).map((option) => option.label);
    expect(labels.slice(0, 3)).toEqual([
      'Ingresos › Nómina',
      'Ingresos › Ingresos extra',
      'Ahorro › Aportación a ahorro',
    ]);
    expect(new Set(categoryOptions(db).map((option) => option.id)).size).toBe(labels.length);
  });

  describe('libro de gastos (ADR-0037)', () => {
    const serial = (iso: string) => {
      const [y = 0, m = 1, d = 1] = iso.split('-').map(Number);
      return (Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86_400_000;
    };
    const left = (cells: readonly unknown[]) => [null, ...cells];
    const right = (cells: readonly unknown[]) => [null, null, null, null, null, null, ...cells];
    const ledger = prepareLedger(
      parseLedger(
        [
          {
            name: 'Abril',
            rows: [
              [null, 'INGRESSOS', null, null, null, null, 'VARIABLES'],
              left(['HIPOTECA', 'Data', 'Transferencia', -278.73]),
              right(['Hogar', serial('2026-04-26'), 'Bajera', -17.99]),
              right([null, serial('2026-05-04'), 'Bizum', 9]),
              right([null, serial('2026-05-04'), 'Bizum 2', 20]),
            ] as never,
          },
        ],
        2026,
      ),
      { name: 'libro.xls', sha256: 'd'.repeat(64) },
    );
    const ledgerBatch = () =>
      ledgerDraftToBatch(
        ledger,
        editLedgerDraft(createLedgerDraft(ledger, new Set(), new Map()), 0, {
          date: '2026-04-05',
        }),
        accountId,
      );

    it('guarda la fecha imputada y vincula las devoluciones con su gasto', () => {
      expect(commitImport(db, ledgerBatch())).toMatchObject({ inserted: 4, periods: ['2026-04'] });
      expect(
        db.rows('SELECT description, op_date, booked_date, period FROM transactions ORDER BY id'),
      ).toEqual([
        {
          description: 'Transferencia',
          op_date: '2026-04-05',
          booked_date: null,
          period: '2026-04',
        },
        { description: 'Bajera', op_date: '2026-04-26', booked_date: null, period: '2026-04' },
        {
          description: 'Bizum',
          op_date: '2026-05-04',
          booked_date: '2026-04-30',
          period: '2026-04',
        },
        {
          description: 'Bizum 2',
          op_date: '2026-05-04',
          booked_date: '2026-04-30',
          period: '2026-04',
        },
      ]);
      expect(
        db.rows(
          `SELECT e.description AS expense, r.description AS refund, x.amount_cents AS cents
           FROM reimbursements x
           JOIN transactions e ON e.id = x.expense_tx_id
           JOIN transactions r ON r.id = x.reimbursement_tx_id`,
        ),
      ).toEqual([{ expense: 'Bajera', refund: 'Bizum', cents: 900 }]);
      expect(db.rows('SELECT bank_profile FROM import_batches')).toEqual([
        { bank_profile: 'libro-excel' },
      ]);
    });

    it('nunca devuelve más de lo que queda del gasto', () => {
      const batch = ledgerBatch();
      const rows = batch.rows.map((row, i) => (i === 3 ? { ...row, refundOf: 1 } : row));
      commitImport(db, { ...batch, rows });
      expect(
        db
          .rows('SELECT amount_cents FROM reimbursements ORDER BY id')
          .map((r) => r['amount_cents']),
      ).toEqual([900, 899]);
    });

    it('al volver a subir el libro no se duplica nada', () => {
      commitImport(db, ledgerBatch());
      expect(commitImport(db, ledgerBatch())).toMatchObject({ inserted: 0, duplicates: 4 });
      expect(count('reimbursements')).toBe(1);
    });

    it('rechaza devoluciones que no apuntan a un gasto del lote', () => {
      const batch = ledgerBatch();
      const pointing = (refundOf: number) => ({
        ...batch,
        rows: batch.rows.map((row, i) => (i === 2 ? { ...row, refundOf } : row)),
      });
      expect(() => importBatchParam(pointing(2))).toThrow(RangeError);
      expect(() => importBatchParam(pointing(3))).toThrow(RangeError);
      expect(() => importBatchParam(pointing(9))).toThrow(RangeError);
      expect(importBatchParam(structuredClone(batch))).toEqual(batch);
    });
  });

  describe('validación de parámetros', () => {
    it('acepta un lote bien formado tal cual', () => {
      expect(importBatchParam(structuredClone(batch()))).toEqual(batch());
      expect(hashesParam({ hashes: ['a'.repeat(64)] })).toEqual(['a'.repeat(64)]);
    });

    it.each([
      ['no es un objeto', () => null],
      ['sin cuenta', (b: ImportBatchInput) => ({ ...b, accountId: undefined })],
      ['cuenta no numérica', (b: ImportBatchInput) => ({ ...b, accountId: '1' })],
      ['cuenta cero', (b: ImportBatchInput) => ({ ...b, accountId: 0 })],
      ['sin filas', (b: ImportBatchInput) => ({ ...b, rows: 'x' })],
      ['perfil vacío', (b: ImportBatchInput) => ({ ...b, profileId: ' ' })],
      ['IBAN completo', (b: ImportBatchInput) => ({ ...b, ibanLast4: 'ES0000000000' })],
      ['hash de fichero corto', (b: ImportBatchInput) => ({ ...b, fileSha256: 'abc' })],
      ['fecha imposible', (b: ImportBatchInput) => ({ ...b, dateFrom: '2026-02-30' })],
      ['saldo con decimales', (b: ImportBatchInput) => ({ ...b, openingBalanceCents: 1.5 })],
      ['recuento negativo', (b: ImportBatchInput) => ({ ...b, duplicateCount: -1 })],
      ['fila que no es objeto', (b: ImportBatchInput) => ({ ...b, rows: [7] })],
      ['importe decimal', (b: ImportBatchInput) => withRow(b, { amountCents: 12.5 })],
      ['importe cero', (b: ImportBatchInput) => withRow(b, { amountCents: 0 })],
      ['concepto vacío', (b: ImportBatchInput) => withRow(b, { description: '' })],
      ['concepto enorme', (b: ImportBatchInput) => withRow(b, { description: 'x'.repeat(501) })],
      ['fecha valor inválida', (b: ImportBatchInput) => withRow(b, { valueDate: 'ayer' })],
      ['categoría no numérica', (b: ImportBatchInput) => withRow(b, { categoryId: '3' })],
      ['origen desconocido', (b: ImportBatchInput) => withRow(b, { categorySource: 'adivinado' })],
      [
        'categoría sin origen',
        (b: ImportBatchInput) => withRow(b, { categoryId: 3, categorySource: 'ninguna' }),
      ],
      ['origen sin categoría', (b: ImportBatchInput) => withRow(b, { categorySource: 'manual' })],
      [
        'regla sin origen de regla',
        (b: ImportBatchInput) =>
          withRow(b, { categoryId: 3, categorySource: 'sugerencia', ruleId: 4 }),
      ],
      [
        'regla no numérica',
        (b: ImportBatchInput) =>
          withRow(b, { categoryId: 3, categorySource: 'regla', ruleId: 'x' }),
      ],
      ['huella inválida', (b: ImportBatchInput) => withRow(b, { dedupeHash: 'zz' })],
      ['fecha imputada inválida', (b: ImportBatchInput) => withRow(b, { bookedDate: 'mayo' })],
      ['devolución con decimales', (b: ImportBatchInput) => withRow(b, { refundOf: 1.5 })],
    ])('rechaza un lote con %s', (_name, alter) => {
      expect(() => importBatchParam(alter(batch()))).toThrow(RangeError);
    });

    it('rechaza huellas que no lo son', () => {
      expect(() => hashesParam({ hashes: ['corta'] })).toThrow(RangeError);
      expect(() => hashesParam({ hashes: 'x' })).toThrow(RangeError);
      expect(() => hashesParam(undefined)).toThrow(RangeError);
    });
  });

  describe('deshacer una importación', () => {
    const imported = () => {
      const { inserted } = commitImport(db, batch());
      const [record] = listImports(db, accountId);
      if (!record) throw new Error('Sin importación');
      return { inserted, record };
    };

    it('lista las importaciones de la cuenta, con lo que guardaron y lo que queda', () => {
      const { inserted, record } = imported();
      expect(record).toMatchObject({
        fileName: 'enero.xls',
        dateFrom: statement.dateFrom,
        dateTo: statement.dateTo,
        saved: inserted,
        remaining: inserted,
        undone: false,
      });
      db.run('DELETE FROM transactions WHERE id = (SELECT min(id) FROM transactions)');
      expect(listImports(db, accountId)[0]).toMatchObject({
        saved: inserted,
        remaining: inserted - 1,
      });
      expect(listImports(db, accountId + 1)).toEqual([]);
    });

    it('borra sus movimientos y deja los demás; reimportar los da otra vez como nuevos', () => {
      const { inserted, record } = imported();
      db.run(
        `INSERT INTO transactions (account_id, op_date, amount_cents, description, origin)
         VALUES (?, '2026-01-05', -100, 'A mano', 'manual')`,
        [accountId],
      );

      expect(undoImport(db, record.id)).toBe(inserted);

      expect(db.rows('SELECT description FROM transactions')).toEqual([{ description: 'A mano' }]);
      expect(listImports(db, accountId)[0]).toMatchObject({ undone: true, remaining: 0 });
      expect(db.rows('SELECT iban_last4, opening_date FROM accounts')).toEqual([
        { iban_last4: null, opening_date: null },
      ]);
      const hashes = batch().rows.map((row) => row.dedupeHash);
      expect(existingDedupeHashes(db, hashes)).toEqual([]);
      expect(commitImport(db, batch()).inserted).toBe(inserted);
      expect(listImports(db, accountId).map((each) => each.undone)).toEqual([false, true]);
    });

    it('si a la cuenta le queda otra importación, conserva lo que sabía de ella', () => {
      const { record } = imported();
      const before = db.rows('SELECT iban_last4, opening_date FROM accounts');
      db.run(
        `INSERT INTO import_batches (account_id, bank_profile, file_name, file_sha256, date_from,
           date_to, rows_total, rows_new, rows_duplicate, rows_error)
         VALUES (?, 'sabadell', 'febrero.xls', ?, '2026-02-01', '2026-02-28', 0, 0, 0, 0)`,
        [accountId, 'd'.repeat(64)],
      );
      undoImport(db, record.id);
      expect(db.rows('SELECT iban_last4, opening_date FROM accounts')).toEqual(before);
    });

    it('avisa antes de lo cambiado, lo vinculado con otros y las cuotas', () => {
      const { inserted, record } = imported();
      expect(importUndoPreview(db, record.id)).toEqual({
        movements: inserted,
        edited: 0,
        linked: 0,
        installments: 0,
      });

      const expense = Number(
        db.value('SELECT id FROM transactions WHERE amount_cents < -100 ORDER BY id LIMIT 1'),
      );
      db.run(`UPDATE transactions SET updated_at = '2030-01-01' WHERE id = ?`, [expense]);
      db.run(
        `INSERT INTO transactions (account_id, op_date, amount_cents, description, origin)
         VALUES (?, '2026-01-05', 100, 'Bizum', 'manual')`,
        [accountId],
      );
      const income = db.lastInsertId();
      db.run(
        `INSERT INTO reimbursements (expense_tx_id, reimbursement_tx_id, amount_cents)
         VALUES (?, ?, 100)`,
        [expense, income],
      );
      db.run(
        `INSERT INTO loans (id, name, kind, installment_cents, installments_total, first_due_date)
         VALUES (1, 'Sofá', 'financiacion', 100, 10, '2026-01-05')`,
      );
      db.run(
        `INSERT INTO loan_installments (loan_id, number, due_date, amount_cents, transaction_id)
         VALUES (1, 1, '2026-01-05', 100, ?)`,
        [expense],
      );

      expect(importUndoPreview(db, record.id)).toEqual({
        movements: inserted,
        edited: 1,
        linked: 1,
        installments: 1,
      });

      undoImport(db, record.id);
      expect(db.value('SELECT count(*) FROM transactions WHERE id = ?', [income])).toBe(1);
      expect(count('reimbursements')).toBe(0);
      expect(db.rows('PRAGMA foreign_key_check')).toEqual([]);
    });

    it('no deshace dos veces ni lo que no existe', () => {
      const { record } = imported();
      undoImport(db, record.id);
      expect(() => undoImport(db, record.id)).toThrow(RangeError);
      expect(() => importUndoPreview(db, 99)).toThrow(RangeError);
      expect(batchIdParam({ batchId: 2 })).toBe(2);
      expect(() => batchIdParam({ batchId: 'x' })).toThrow(RangeError);
    });
  });

  it('da los movimientos añadidos a mano en la cuenta, no los importados ni los de otra', () => {
    commitImport(db, batch());
    const other = createAccount(db, { name: 'Ahorro', institution: 'BBVA' });
    const add = (account: number, description: string) =>
      createTransaction(db, {
        accountId: account,
        date: '2026-01-10',
        amountCents: -6909,
        description,
        categoryId: null,
        categorySource: 'ninguna',
        ruleId: null,
        note: null,
      });
    const id = add(accountId, 'Luz');
    add(other, 'Luz de la otra casa');

    expect(manualMovements(db, accountId)).toEqual([
      { id, date: '2026-01-10', amountCents: -6909, description: 'Luz' },
    ]);
  });
});

function withRow(batch: ImportBatchInput, change: Record<string, unknown>) {
  return { ...batch, rows: batch.rows.map((row, i) => (i === 0 ? { ...row, ...change } : row)) };
}
