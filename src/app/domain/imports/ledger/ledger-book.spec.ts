import type { CategoryGroup, Subcategory } from '../../categories/category-tree';
import type { CategoryKind } from '../../categories/category-kind';
import type { SplitRow, TransactionRow } from '../../reports/transaction-row';
import type { RawCell } from '../bank-statement';
import {
  AMOUNT_FORMAT,
  DATE_FORMAT,
  LedgerBookError,
  buildLedgerBook,
  excelSerial,
  ledgerBookFileName,
  type BookSheet,
  type LedgerBook,
  type LedgerBookInput,
} from './ledger-book';
import { isLedgerWorkbook, ledgerYear, parseLedger, type RawWorkbookSheet } from './ledger';

function sub(id: number, name: string, kind: CategoryKind, ca?: string): Subcategory {
  return {
    id,
    name,
    sourceName: name,
    sourceLanguage: 'es',
    translations: ca ? { ca } : {},
    kind,
    transactionCount: 0,
  };
}

function group(
  id: number,
  name: string,
  subcategories: readonly Subcategory[],
  ca?: string,
): CategoryGroup {
  return {
    id,
    name,
    sourceName: name,
    sourceLanguage: 'es',
    translations: ca ? { ca } : {},
    color: null,
    transactionCount: 0,
    subcategories,
  };
}

/** Un árbol como la plantilla, en castellano con traducción al catalán. */
const TREE: readonly CategoryGroup[] = [
  group(1, 'Ahorro', [sub(11, 'Hucha', 'ahorro', 'Guardiola')], 'Estalvi'),
  group(2, 'Suministros', [sub(21, 'Luz', 'gasto', 'Llum')], 'Subministraments'),
  group(3, 'Ingresos', [sub(31, 'Nómina', 'ingreso', 'Nòmina')], 'Ingressos'),
  group(
    4,
    'Variables',
    [sub(41, 'Comida', 'gasto', 'Menjar'), sub(42, 'Hogar', 'gasto', 'Llar')],
    'Variables',
  ),
];

let nextId = 1;

function tx(
  overrides: Partial<TransactionRow> & Pick<TransactionRow, 'opDate' | 'amountCents'>,
): TransactionRow {
  return {
    id: nextId++,
    bookedDate: overrides.opDate,
    dateChanged: false,
    period: overrides.opDate.slice(0, 7),
    description: 'Movimiento',
    note: null,
    accountName: 'Cuenta',
    categoryName: null,
    subcategoryName: null,
    categoryColor: null,
    shared: false,
    reimbursement: false,
    transfer: false,
    installment: null,
    manual: false,
    originalDescription: null,
    categoryId: null,
    splits: [],
    refundingCents: 0,
    refunds: [],
    refundable: overrides.amountCents < 0,
    links: [],
    ...overrides,
  };
}

function split(overrides: Partial<SplitRow> & Pick<SplitRow, 'id' | 'amountCents'>): SplitRow {
  return {
    description: 'PARTE',
    categoryId: null,
    categoryName: null,
    subcategoryName: null,
    categoryColor: null,
    shared: false,
    refundsTo: [],
    ...overrides,
  };
}

function book(
  transactions: readonly TransactionRow[],
  overrides: Partial<LedgerBookInput> = {},
): LedgerBook {
  return buildLedgerBook({
    year: 2026,
    language: 'ca',
    accountName: 'La Caixa',
    transactions,
    categories: TREE,
    ...overrides,
  });
}

/** Lo que leería el lector del fichero: solo los valores, anclados en A1. */
function asRead(ledger: LedgerBook): RawWorkbookSheet[] {
  return ledger.sheets.map((sheet) => ({
    name: sheet.name,
    rows: sheet.rows.map((row) => row.map((cell): RawCell => cell?.value ?? null)),
  }));
}

function sheetNamed(ledger: LedgerBook, name: string): BookSheet {
  const sheet = ledger.sheets.find((s) => s.name === name);
  if (!sheet) throw new Error(`no hay hoja ${name}`);
  return sheet;
}

/** El contenido de una celda (`E6`) de una hoja. */
function at(sheet: BookSheet, address: string) {
  const match = /^([A-Z]+)(\d+)$/.exec(address);
  if (!match) throw new Error(address);
  const column = [...(match[1] ?? '')].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
  return sheet.rows[Number(match[2]) - 1]?.[column] ?? null;
}

describe('exportar el libro de gastos: estructura', () => {
  const ledger = book([
    tx({ opDate: '2026-01-28', amountCents: 150000, categoryId: 31, description: 'NOMINA' }),
    tx({ opDate: '2026-03-05', amountCents: -4890, categoryId: 21, description: 'RECIBO LUZ' }),
    tx({ opDate: '2026-03-07', amountCents: -6230, categoryId: 41, description: 'SUPER' }),
  ]);

  it('tiene resumen con el año, los meses hasta el último con datos (el más reciente primero) y plantilla', () => {
    expect(ledger.sheets.map((s) => s.name)).toEqual([
      '2026',
      'Març',
      'Febrer',
      'Gener',
      'Plantilla',
    ]);
    expect(ledger.fileName).toBe('despesa_2026_la-caixa.xlsx');
  });

  it('cada hoja de mes tiene su título y los dos paneles: ingresos en B y variables en G', () => {
    const march = sheetNamed(ledger, 'Març');
    expect(at(march, 'B2')?.value).toBe('MARÇ');
    expect(at(march, 'B4')?.value).toBe('INGRESSOS');
    expect(at(march, 'G4')?.value).toBe('VARIABLES');
    expect(march.widths).toHaveLength(10);
  });

  it('las categorías son secciones y las subcategorías bloques, con fecha, concepto, importe y subtotal', () => {
    const march = sheetNamed(ledger, 'Març');
    // Ingresos van primero, bajo la cabecera del panel, aunque el árbol los tenga después.
    expect(at(march, 'B6')).toEqual({ value: 'Nòmina' });
    expect(at(march, 'E6')).toEqual({ value: 0, format: AMOUNT_FORMAT });
    expect(at(march, 'E7')).toEqual({ value: 0, format: AMOUNT_FORMAT, formula: 'SUM(E6:E6)' });
    // Solo salen las subcategorías con movimientos ese año: aquí no hay ahorro.
    expect(at(march, 'B9')?.value).toBe('SUBMINISTRAMENTS');
    expect(march.rows[9]?.[1]).toBeUndefined();
    expect(at(march, 'B11')?.value).toBe('Llum');
    expect(at(march, 'C11')).toEqual({ value: excelSerial('2026-03-05'), format: DATE_FORMAT });
    expect(at(march, 'D11')?.value).toBe('RECIBO LUZ');
    expect(at(march, 'E11')?.value).toBe(-48.9);
    expect(at(march, 'E12')).toMatchObject({ value: -48.9, formula: 'SUM(E11:E11)' });
    expect(at(march, 'G6')?.value).toBe('Menjar');
    expect(at(march, 'J6')?.value).toBe(-62.3);
  });

  it('la plantilla lleva los textos de relleno en cada bloque', () => {
    const template = sheetNamed(ledger, 'Plantilla');
    expect(at(template, 'B2')?.value).toBe('PLANTILLA_MES');
    expect([at(template, 'C6')?.value, at(template, 'D6')?.value]).toEqual(['Data', 'Descripció']);
  });

  it('el resumen enlaza el subtotal de cada bloque en cada mes y los suma', () => {
    const summary = sheetNamed(ledger, '2026');
    expect(at(summary, 'B2')?.value).toBe(2026);
    expect(at(summary, 'E4')?.value).toBe('Gener');
    expect(at(summary, 'R4')?.value).toBe('TOTAL');
    expect(at(summary, 'B5')?.value).toBe('INGRESSOS');
    expect(at(summary, 'C5')?.value).toBe('Nòmina');
    expect(at(summary, 'E5')).toMatchObject({ value: 1500, formula: "'Gener'!E7" });
    expect(at(summary, 'G5')).toMatchObject({ value: 0, formula: "'Març'!E7" });
    expect(at(summary, 'H5')).toBeNull();
    expect(at(summary, 'R5')).toMatchObject({ value: 1500, formula: 'SUM(E5:P5)' });
    const total = summary.rows.findIndex((row) => row[1]?.value === 'TOTAL');
    expect(summary.rows[total]?.[6]).toMatchObject({ value: -111.2 });
    expect(summary.rows[total]?.[17]).toMatchObject({ value: 1500 - 111.2 });
  });

  it('en castellano usa los meses y las cabeceras en castellano', () => {
    const es = book([tx({ opDate: '2026-02-01', amountCents: -100, categoryId: 41 })], {
      language: 'es',
    });
    expect(es.sheets.map((s) => s.name)).toEqual(['2026', 'Febrero', 'Enero', 'Plantilla']);
    const feb = sheetNamed(es, 'Febrero');
    expect(at(feb, 'B4')?.value).toBe('INGRESOS');
    expect(at(feb, 'G6')?.value).toBe('Comida');
    expect(es.fileName).toBe('gastos_2026_la-caixa.xlsx');
  });

  it('sin movimientos en el año no hay libro', () => {
    expect(() => book([tx({ opDate: '2025-12-31', amountCents: -100 })])).toThrow(LedgerBookError);
  });
});

describe('exportar el libro de gastos: ida y vuelta', () => {
  it('lo que se exporta se vuelve a leer igual con el lector del libro', () => {
    const dinner = tx({
      opDate: '2026-04-26',
      amountCents: -1799,
      categoryId: 42,
      description: 'Bajera',
      shared: true,
    });
    const bizum = tx({
      opDate: '2026-05-04',
      period: '2026-05',
      amountCents: 900,
      categoryId: 31,
      description: 'Bizum - Bajera',
      reimbursement: true,
    });
    const withRefund: TransactionRow = {
      ...dinner,
      refunds: [
        {
          transactionId: bizum.id,
          splitId: null,
          date: '2026-05-04',
          description: 'Bizum - Bajera',
          amountCents: 900,
        },
      ],
    };
    const ledger = book([
      tx({ opDate: '2026-04-10', amountCents: 150000, categoryId: 31, description: 'Nòmina' }),
      tx({ opDate: '2026-04-01', amountCents: -10000, categoryId: 11, description: 'Hucha' }),
      withRefund,
      bizum,
      tx({ opDate: '2026-04-12', amountCents: -2000, description: 'Sin clasificar' }),
      tx({ opDate: '2026-04-13', amountCents: -500, categoryId: 999, description: 'Borrada' }),
    ]);
    const sheets = asRead(ledger);
    expect(isLedgerWorkbook(sheets)).toBe(true);
    expect(ledgerYear(sheets, 'x.xlsx')).toBe(2026);
    const parsed = parseLedger(sheets, 2026);
    expect(parsed.mismatches).toEqual([]);
    expect(parsed.errors).toEqual([]);
    expect(parsed.language).toBe('ca');
    expect(
      parsed.movements.map((m) => [m.period, m.section, m.block, m.opDate, m.amountCents]),
    ).toEqual([
      ['2026-04', 'INGRESSOS', 'Nòmina', '2026-04-10', 150000],
      ['2026-04', 'ESTALVI', 'Guardiola', '2026-04-01', -10000],
      ['2026-04', 'SENSE CATEGORIA', 'Sense categoria', '2026-04-12', -2000],
      ['2026-04', 'SENSE CATEGORIA', 'Sense categoria', '2026-04-13', -500],
      ['2026-04', 'VARIABLES', 'Llar', '2026-04-26', -1799],
      // El Bizum va debajo del gasto, en su mes, y se propone como su devolución.
      ['2026-04', 'VARIABLES', 'Llar', '2026-05-04', 900],
    ]);
    expect(parsed.movements[5]?.refundOf).toBe(4);
    expect(parsed.movements[5]?.bookedDate).toBe('2026-04-30');
  });

  it('un libro en castellano también se vuelve a leer', () => {
    const ledger = book(
      [
        tx({ opDate: '2026-01-28', amountCents: 150000, categoryId: 31, description: 'NOMINA' }),
        tx({ opDate: '2026-01-30', amountCents: -500, categoryId: 41, description: 'PAN' }),
      ],
      { language: 'es' },
    );
    const parsed = parseLedger(asRead(ledger), 2026);
    expect(parsed.language).toBe('es');
    expect(parsed.movements.map((m) => [m.section, m.block, m.amountCents])).toEqual([
      ['INGRESOS', 'Nómina', 150000],
      ['VARIABLES', 'Comida', -500],
    ]);
  });
});

describe('exportar el libro de gastos: divisiones y devoluciones', () => {
  it('cada parte va en su bloque y lo que queda sin dividir en el del movimiento', () => {
    const ledger = book([
      tx({
        opDate: '2026-02-03',
        amountCents: -10000,
        categoryId: 41,
        description: 'COMPRA',
        splits: [split({ id: 7, amountCents: -3000, categoryId: 42, description: 'SABANAS' })],
      }),
    ]);
    const parsed = parseLedger(asRead(ledger), 2026);
    expect(parsed.movements.map((m) => [m.block, m.description, m.amountCents])).toEqual([
      ['Menjar', 'COMPRA', -7000],
      ['Llar', 'COMPRA › SABANAS', -3000],
    ]);
  });

  it('una división sin resto no deja fila del movimiento', () => {
    const ledger = book([
      tx({
        opDate: '2026-02-03',
        amountCents: -3000,
        categoryId: 41,
        description: 'COMPRA',
        splits: [split({ id: 8, amountCents: -3000, categoryId: 42, description: '' })],
      }),
    ]);
    const parsed = parseLedger(asRead(ledger), 2026);
    expect(parsed.movements.map((m) => [m.block, m.description])).toEqual([['Llar', 'COMPRA']]);
  });

  it('lo que un ingreso devuelve no cuenta en el ingreso, también si devuelve con una parte', () => {
    const income = tx({
      opDate: '2026-03-10',
      amountCents: 5000,
      categoryId: 31,
      description: 'BIZUM',
      splits: [split({ id: 9, amountCents: 2000, categoryId: 31, description: 'LUZ' })],
    });
    const expense = tx({
      opDate: '2026-03-01',
      amountCents: -4000,
      categoryId: 21,
      description: 'LUZ',
      refunds: [
        {
          transactionId: income.id,
          splitId: 9,
          date: '2026-03-10',
          description: 'B',
          amountCents: 2000,
        },
        {
          transactionId: income.id,
          splitId: null,
          date: '2026-03-10',
          description: 'B',
          amountCents: 1000,
        },
      ],
    });
    const parsed = parseLedger(asRead(book([expense, income])), 2026);
    expect(parsed.movements.map((m) => [m.block, m.amountCents])).toEqual([
      ['Nòmina', 2000],
      ['Llum', -4000],
      ['Llum', 2000],
      ['Llum', 1000],
    ]);
  });

  it('las devoluciones de un gasto dividido van debajo de su parte compartida', () => {
    const ledger = book([
      tx({
        opDate: '2026-03-01',
        amountCents: -5000,
        categoryId: 41,
        description: 'CENA',
        splits: [
          split({ id: 10, amountCents: -2000, categoryId: 42, description: 'MIA', shared: true }),
        ],
        refunds: [
          {
            transactionId: 999,
            splitId: null,
            date: '2026-03-02',
            description: 'BIZUM',
            amountCents: 1000,
          },
        ],
      }),
    ]);
    const parsed = parseLedger(asRead(ledger), 2026);
    expect(parsed.movements.map((m) => [m.block, m.amountCents])).toEqual([
      ['Menjar', -3000],
      ['Llar', -2000],
      ['Llar', 1000],
    ]);
  });
});

describe('exportar el libro de gastos: nombre del fichero', () => {
  it('lleva el año y la cuenta sin tildes ni símbolos', () => {
    expect(
      ledgerBookFileName({ year: 2025, language: 'es', accountName: ' Cuenta Ñandú (BBVA) ' }),
    ).toBe('gastos_2025_cuenta-nandu-bbva.xlsx');
    expect(ledgerBookFileName({ year: 2025, language: 'ca', accountName: '···' })).toBe(
      'despesa_2025.xlsx',
    );
  });
});
