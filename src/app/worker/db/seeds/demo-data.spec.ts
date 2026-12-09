import sqlite3InitModule, { type Database, type Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import { groupFixedPayments } from '@domain/recurring/fixed-payments';
import { groupLoans } from '@domain/recurring/loans';
import { migrate } from '../migrate';
import { MIGRATIONS } from '../migrations';
import { fixedPayments, loans } from '../queries/fixed-payments';
import { monthReport } from '../queries/reports';
import { wrapDatabase, type SqlDb } from '../sql-db';
import { CATEGORY_TEMPLATE } from './category-template';
import { DEMO_EXTRA_CATEGORIES, DEMO_PERIODS, loadDemoData } from './demo-data';

describe('datos de demo', () => {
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
    loadDemoData(db);
  });

  afterEach(() => raw.close());

  const values = (sql: string) => db.rows(sql).map((r) => Object.values(r)[0]);

  it('deja la BD íntegra', () => {
    expect(db.value('PRAGMA integrity_check')).toBe('ok');
    expect(db.rows('PRAGMA foreign_key_check')).toEqual([]);
  });

  it('reparte los movimientos en los meses de la demo', () => {
    expect(values('SELECT DISTINCT period FROM transactions ORDER BY period')).toEqual([
      ...DEMO_PERIODS,
    ]);
  });

  it('tiene movimientos en todos los bloques de la plantilla', () => {
    const groups = values(`
      SELECT DISTINCT coalesce(p.name, c.name) FROM transactions t
      JOIN categories c ON c.id = t.category_id
      LEFT JOIN categories p ON p.id = c.parent_id
      ORDER BY 1`);
    expect(groups).toEqual(CATEGORY_TEMPLATE.map((g) => g.name).sort());
  });

  it('añade categorías propias de la demo que la plantilla no tiene', () => {
    const templateNames = CATEGORY_TEMPLATE.flatMap((g) => g.children.map(([name]) => name));
    for (const [, name] of DEMO_EXTRA_CATEGORIES) {
      expect(templateNames).not.toContain(name);
      expect(
        db.value(
          'SELECT count(*) FROM transactions t JOIN categories c ON c.id = t.category_id WHERE c.name = ?',
          [name],
        ),
      ).toBeGreaterThan(0);
    }
  });

  it('cubre todas las tablas del modelo', () => {
    for (const table of [
      'accounts',
      'people',
      'rules',
      'transfers',
      'shared_expenses',
      'reimbursements',
      'loans',
      'loan_installments',
      'recurring_series',
      'recurring_occurrences',
      'budgets',
    ]) {
      expect(Number(db.value(`SELECT count(*) FROM ${table}`)), table).toBeGreaterThan(0);
    }
  });

  it('deja pendiente de cobrar el seguro del hogar de agosto y la compra de septiembre', () => {
    expect(db.value('SELECT sum(pending_cents) FROM shared_expense_status')).toBe(9210 + 3929);
  });

  it('reparte un Bizum de septiembre a una subcategoría, sin enlazarlo a ningún gasto', () => {
    expect(
      db.rows(
        `SELECT c.name, r.amount_cents FROM reimbursements r JOIN categories c ON c.id = r.category_id`,
      ),
    ).toEqual([{ name: 'Comida', amount_cents: 1163 }]);
  });

  it('imputa a septiembre los reembolsos que llegan en octubre', () => {
    expect(
      db.rows(
        `SELECT op_date, period FROM transactions WHERE period <> substr(op_date, 1, 7)
         ORDER BY op_date`,
      ),
    ).toEqual([
      { op_date: '2026-10-02', period: '2026-09' },
      { op_date: '2026-10-03', period: '2026-09' },
    ]);
  });

  it('cubre el año 2026 entero', () => {
    expect([...DEMO_PERIODS]).toEqual(
      Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`),
    );
  });

  it('paga las cuotas de los préstamos seguidas, una por mes, sin saltos ni repeticiones', () => {
    const rows = db.rows(`
      SELECT l.name, count(*) AS n, min(i.number) AS first, max(i.number) AS last
      FROM loan_installments i JOIN loans l ON l.id = i.loan_id
      GROUP BY l.name ORDER BY l.name`);
    expect(rows).toEqual([
      { name: 'Aplazamiento IRPF', n: 12, first: 1, last: 12 },
      { name: 'Hipoteca', n: 12, first: 57, last: 68 },
      { name: 'Muebles de cocina', n: 9, first: 2, last: 10 },
      { name: 'Móvil', n: 3, first: 1, last: 3 },
      { name: 'Portátil', n: 3, first: 1, last: 3 },
      { name: 'Sofá', n: 12, first: 13, last: 24 },
    ]);
  });

  it('ninguna cuenta se queda en números rojos en ningún momento del año', () => {
    const lowest = db.rows(`
      SELECT a.name, min(running) AS lowest FROM accounts a JOIN (
        SELECT account_id,
          sum(amount_cents) OVER (PARTITION BY account_id ORDER BY op_date, id) AS running
        FROM transactions) r ON r.account_id = a.id
      GROUP BY a.id`);
    for (const row of lowest) {
      const opening = Number(
        db.value('SELECT opening_balance_cents FROM accounts WHERE name = ?', [
          String(row['name']),
        ]),
      );
      expect(opening + Number(row['lowest']), String(row['name'])).toBeGreaterThan(0);
    }
  });

  it('cumple en noviembre la revisión anual de la caldera', () => {
    expect(
      db.rows(`
        SELECT o.due_date, o.status FROM recurring_occurrences o
        JOIN recurring_series s ON s.id = o.series_id WHERE s.name = 'Revisión de la caldera'`),
    ).toEqual([{ due_date: '2026-11-15', status: 'cumplida' }]);
  });

  it('tiene suscripciones que suben y bajan de precio, una sugerencia y una finalizada', () => {
    const groups = groupFixedPayments(fixedPayments(db, 1), '2026-12-31');
    expect(groups.subscriptions.map((p) => p.row.name)).toEqual([
      'Fibra y móvil Demo',
      'Gimnasio Demo',
      'Streaming Demo',
    ]);
    expect(
      groups.changesThisYear.map((p) => [
        p.row.name,
        p.lastChange?.fromCents,
        p.lastChange?.toCents,
      ]),
    ).toEqual([
      ['Fibra y móvil Demo', 4500, 3990],
      ['Streaming Demo', 1299, 1399],
    ]);
    expect(groups.suggestions.map((p) => p.row.name)).toEqual(['Nube Demo']);
    expect(groups.ended.map((p) => p.row.name)).toEqual(['Revista Demo']);
  });

  it('acaba el año con dos financiaciones en curso además de la hipoteca', () => {
    expect(groupLoans(loans(db, 1)).active.map((l) => [l.row.name, l.paidCount])).toEqual([
      ['Portátil', 3],
      ['Móvil', 3],
      ['Hipoteca', 68],
    ]);
  });

  it('termina la financiación de la cocina en septiembre (10/10)', () => {
    expect(
      db.value(`
        SELECT t.op_date FROM loan_installments i
        JOIN loans l ON l.id = i.loan_id JOIN transactions t ON t.id = i.transaction_id
        WHERE l.name = 'Muebles de cocina' AND i.number = l.installments_total`),
    ).toBe('2026-09-02');
  });

  it('es anónima: ningún dato real del Excel', () => {
    const texts = values(`
      SELECT description FROM transactions UNION ALL SELECT name FROM accounts
      UNION ALL SELECT name FROM people UNION ALL SELECT ifnull(lender, '') FROM loans`).join('\n');
    for (const real of [
      'Sergio',
      'Onieva',
      'Sabadell',
      'Caixa',
      'Cetelem',
      'N26',
      'Goin',
      'Ikea',
    ]) {
      expect(texts).not.toContain(real);
    }
  });

  it('septiembre da las cifras que enseña la landing (pages/shell/demo-preview.ts)', () => {
    const report = monthReport(db, '2026-09');
    const spent = report.groups
      .filter((g) => g.totalCents < 0)
      .sort((a, b) => a.totalCents - b.totalCents)
      .slice(0, 4);

    expect([report.incomeCents, report.expenseCents, report.savingsCents]).toEqual([
      185000, -80894, 20000,
    ]);
    expect(spent.map((g) => [g.name, g.totalCents])).toEqual([
      ['Hipoteca y vivienda', -28757],
      ['Préstamos y financiaciones', -27694],
      ['Variables', -11793],
      ['Suministros', -6500],
    ]);
  });
});
