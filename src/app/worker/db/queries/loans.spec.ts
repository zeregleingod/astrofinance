import sqlite3InitModule, { type Database, type Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import type { LoanDraft, LoanSave } from '@domain/recurring/loan-draft';
import { migrate } from '../migrate';
import { MIGRATIONS } from '../migrations';
import { wrapDatabase, type SqlDb } from '../sql-db';
import { loans } from './fixed-payments';
import {
  candidateSearchParam,
  deleteLoan,
  loanDetail,
  loanSaveParam,
  loanStatusParam,
  matchRequestParam,
  paymentCandidates,
  people,
  proposeInstallmentLinks,
  saveLoan,
  setLoanStatus,
} from './loans';

describe('alta y edición de financiaciones', () => {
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
    db.run(`INSERT INTO categories (id, name, kind) VALUES (10, 'Préstamos', 'gasto')`);
    db.run(
      `INSERT INTO categories (id, name, kind, parent_id) VALUES (11, 'Financiaciones', 'gasto', 10)`,
    );
  });

  afterEach(() => raw.close());

  let nextTx = 1;
  const tx = (date: string, cents: number, concept = 'CARGO', account = 1) => {
    const id = nextTx++;
    db.run(
      `INSERT INTO transactions (id, account_id, op_date, amount_cents, description,
         category_source, origin) VALUES (?, ?, ?, ?, ?, 'ninguna', 'manual')`,
      [id, account, date, cents, concept],
    );
    return id;
  };

  const draft = (patch: Partial<LoanDraft> = {}): LoanDraft => ({
    name: 'Lavadora',
    kind: 'financiacion',
    lender: 'Electrohogar Demo',
    accountId: 1,
    categoryId: 11,
    installmentCents: 4550,
    installmentsTotal: 10,
    firstDueDate: '2026-07-05',
    principalCents: 42900,
    annualRateBp: null,
    sharedPersonId: null,
    sharedPersonName: null,
    sharedCents: null,
    ...patch,
  });

  const save = (patch: Partial<LoanSave> = {}) =>
    saveLoan(db, { id: null, draft: draft(), installments: [], ...patch });

  it('da de alta la financiación con sus cuotas vencidas: pagadas, sin movimiento o pendientes', () => {
    const july = tx('2026-07-06', -4550, 'ELECTROHOGAR 01/10');
    const result = save({
      installments: [
        { number: 1, transactionId: july, paidOffBook: false },
        { number: 2, transactionId: null, paidOffBook: true },
        { number: 3, transactionId: null, paidOffBook: false },
      ],
    });
    expect(result).toEqual({ ok: true, id: expect.any(Number) });
    const [row] = loans(db, 1);
    expect(row).toMatchObject({
      name: 'Lavadora',
      lender: 'Electrohogar Demo',
      installmentCents: 4550,
      installmentsTotal: 10,
      firstDueDate: '2026-07-05',
    });
    expect(row?.installments).toEqual([
      { number: 1, dueDate: '2026-07-05', cents: 4550, paid: true },
      { number: 2, dueDate: '2026-08-05', cents: 4550, paid: true },
      { number: 3, dueDate: '2026-09-05', cents: 4550, paid: false },
    ]);
  });

  it('no deja repetir el nombre de otra financiación', () => {
    save();
    expect(save({ draft: draft({ name: 'LAVADORA' }) })).toEqual({ ok: false, error: 'nameTaken' });
  });

  it('comparte con una persona que ya existe o con una nueva', () => {
    save({ draft: draft({ sharedPersonId: 1, sharedCents: 2275 }) });
    save({ draft: draft({ name: 'Coche', sharedPersonName: 'Sam', sharedCents: 1000 }) });
    expect(loans(db, 1).map((l) => [l.name, l.sharedWith, l.sharedCents])).toEqual([
      ['Coche', 'Sam', 1000],
      ['Lavadora', 'Alex', 2275],
    ]);
    expect(people(db)).toEqual([
      { id: 1, name: 'Alex' },
      { id: 2, name: 'Sam' },
    ]);
  });

  it('al editar cambia los datos, mueve los enlaces y quita las cuotas que sobran', () => {
    const a = tx('2026-07-06', -4550);
    const b = tx('2026-08-05', -4550);
    const created = save({
      installments: [
        { number: 1, transactionId: a, paidOffBook: false },
        { number: 2, transactionId: b, paidOffBook: false },
      ],
    });
    if (!created.ok) throw new Error('no se guardó');
    db.run(
      `INSERT INTO loan_installments (loan_id, number, due_date, amount_cents)
       VALUES (?, 9, '2027-03-05', 4550)`,
      [created.id],
    );
    // El primero pasa a la cuota 2 y la 1 se queda sin pagar; 8 cuotas en vez de 10.
    saveLoan(db, {
      id: created.id,
      draft: draft({ name: 'Lavadora nueva', installmentsTotal: 8, installmentCents: 5000 }),
      installments: [
        { number: 1, transactionId: null, paidOffBook: false },
        { number: 2, transactionId: a, paidOffBook: false },
      ],
    });
    const [row] = loans(db, 1);
    expect(row?.name).toBe('Lavadora nueva');
    expect(row?.installments).toEqual([
      { number: 1, dueDate: '2026-07-05', cents: 5000, paid: false },
      { number: 2, dueDate: '2026-08-05', cents: 5000, paid: true },
    ]);
  });

  it('lee una financiación para editarla, con el movimiento de cada cuota', () => {
    const a = tx('2026-07-06', -4550, 'ELECTROHOGAR 01/10');
    const created = save({
      draft: draft({ sharedPersonId: 1, sharedCents: 2275 }),
      installments: [
        { number: 1, transactionId: a, paidOffBook: false },
        { number: 2, transactionId: null, paidOffBook: true },
      ],
    });
    if (!created.ok) throw new Error('no se guardó');
    expect(loanDetail(db, created.id)).toEqual({
      id: created.id,
      status: 'activo',
      draft: draft({ sharedPersonId: 1, sharedCents: 2275 }),
      installments: [
        {
          number: 1,
          transaction: {
            id: a,
            date: '2026-07-06',
            concept: 'ELECTROHOGAR 01/10',
            cents: 4550,
            takenBy: null,
          },
          paidOffBook: false,
        },
        { number: 2, transaction: null, paidOffBook: true },
      ],
    });
  });

  it('busca cargos de la cuenta por fechas, importe y concepto, y dice qué pagan ya', () => {
    const mine = tx('2026-09-12', -4550, 'Recibo Electrohogar');
    tx('2026-09-06', -5000, 'GASOLINERA');
    tx('2026-09-07', 4550, 'BIZUM RECIBIDO');
    tx('2026-09-08', -4550, 'OTRA CUENTA', 2);
    const taken = tx('2026-09-10', -4550, 'MÓVIL');
    db.run(
      `INSERT INTO loans (id, name, kind, installment_cents, installments_total, first_due_date)
       VALUES (50, 'Móvil', 'financiacion', 4550, 24, '2026-09-10')`,
    );
    db.run(
      `INSERT INTO loan_installments (loan_id, number, due_date, amount_cents, transaction_id)
       VALUES (50, 1, '2026-09-10', 4550, ?)`,
      [taken],
    );
    const search = { accountId: 1, loanId: null, from: '2026-08-29', to: '2026-10-05', query: '' };
    const found = paymentCandidates(db, { ...search, cents: 4550 });
    expect(found.map((c) => [c.id, c.takenBy])).toEqual([
      [taken, { kind: 'loan', name: 'Móvil', number: 1, total: 24 }],
      [mine, null],
    ]);
    expect(paymentCandidates(db, { ...search, cents: null })).toHaveLength(3);
    expect(paymentCandidates(db, { ...search, cents: null, query: 'electro' })).toEqual([
      { id: mine, date: '2026-09-12', concept: 'Recibo Electrohogar', cents: 4550, takenBy: null },
    ]);
    // Los enlaces de la financiación que se edita no cuentan como ocupados.
    expect(paymentCandidates(db, { ...search, loanId: 50, cents: 4550 })[0]?.takenBy).toBeNull();
    expect(
      paymentCandidates(db, { ...search, from: null, to: null, cents: null, query: '' }),
    ).toHaveLength(3);
  });

  it('propone los movimientos de las cuotas vencidas', () => {
    const a = tx('2026-07-06', -4550, 'ELECTROHOGAR FINANCIA 01/10');
    const b = tx('2026-08-05', -4550, 'ELECTROHOGAR FINANCIA 02/10');
    const matches = proposeInstallmentLinks(db, {
      accountId: 1,
      loanId: null,
      cents: 4550,
      dues: [
        { number: 1, dueDate: '2026-07-05' },
        { number: 2, dueDate: '2026-08-05' },
        { number: 3, dueDate: '2026-09-05' },
      ],
      hints: ['Lavadora', null],
    });
    expect(matches.map((m) => [m.status, m.candidate?.id ?? null])).toEqual([
      ['found', a],
      ['found', b],
      ['missing', null],
    ]);
  });

  it('termina antes una financiación y la borra sin tocar sus movimientos', () => {
    const a = tx('2026-07-06', -4550);
    const created = save({ installments: [{ number: 1, transactionId: a, paidOffBook: false }] });
    if (!created.ok) throw new Error('no se guardó');
    setLoanStatus(db, { id: created.id, status: 'cancelado' });
    expect(loans(db, 1)[0]?.status).toBe('cancelado');
    deleteLoan(db, created.id);
    expect(loans(db, 1)).toEqual([]);
    expect(db.value('SELECT count(*) FROM loan_installments')).toBe(0);
    expect(db.value('SELECT count(*) FROM transactions WHERE id = ?', [a])).toBe(1);
  });

  it('comprueba la forma de lo que llega de la página', () => {
    expect(() => loanSaveParam({})).toThrow(RangeError);
    expect(() => loanSaveParam({ id: null, draft: draft({ name: '' }), installments: [] })).toThrow(
      RangeError,
    );
    expect(() =>
      loanSaveParam({
        id: null,
        draft: draft(),
        installments: [{ number: 11, transactionId: null, paidOffBook: false }],
      }),
    ).toThrow(RangeError);
    expect(loanSaveParam({ id: null, draft: draft(), installments: [] }).draft.name).toBe(
      'Lavadora',
    );
    expect(() => loanStatusParam({ id: 1, status: 'otro' })).toThrow(RangeError);
    expect(() => candidateSearchParam({ accountId: 1 })).toThrow(RangeError);
    expect(() => matchRequestParam({ accountId: 1, cents: -1, dues: [], hints: [] })).toThrow(
      RangeError,
    );
  });
});
