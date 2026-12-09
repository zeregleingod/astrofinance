import {
  MAX_STATEMENT_BYTES,
  MAX_STATEMENT_ROWS,
  StatementError,
} from '@domain/imports/bank-statement';
import { utils, write } from 'xlsx';
import {
  SABADELL_HOLDER,
  SABADELL_IBAN,
  SABADELL_ROWS,
  sabadellSheet,
} from '../../../testing/sabadell-sheet';
import { createImportHandlers } from './import-handlers';
import { readSheet, readWorkbook } from './read-sheet';

type BookType = 'biff8' | 'xlsx' | 'csv';

/** Un fichero real en memoria, con las celdas combinadas del preámbulo del banco. */
function file(bookType: BookType, rows: readonly (readonly unknown[])[] = sabadellSheet()) {
  const sheet = utils.aoa_to_sheet(rows.map((row) => [...row]));
  sheet['!merges'] = [
    { s: { c: 0, r: 0 }, e: { c: 1, r: 0 } },
    { s: { c: 0, r: 2 }, e: { c: 6, r: 2 } },
  ];
  const book = utils.book_new();
  utils.book_append_sheet(book, sheet, 'Hoja1');
  return new Uint8Array(write(book, { bookType, type: 'array' }) as ArrayBuffer);
}

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    if (error instanceof StatementError) return error.code;
    throw error;
  }
  return undefined;
};

describe('readSheet', () => {
  it.each<BookType>(['biff8', 'xlsx'])('lee un %s con textos, números y celdas vacías', (type) => {
    const sheet = readSheet(file(type));

    expect(sheet).toHaveLength(sabadellSheet().length);
    expect(sheet[8]).toEqual(sabadellSheet()[8]);
    expect(sheet[9]?.slice(0, 5)).toEqual(SABADELL_ROWS[0]?.slice(0, 5));
    expect(sheet[16]?.[1]).toBe('ABONO PROMOCIÓN');
    expect(sheet[2]?.every((cell) => cell === null)).toBe(true);
  });

  it('decide el tipo por el contenido: un CSV queda como texto sin interpretar', () => {
    const csv = new TextEncoder().encode(
      'F. Operativa;Concepto;Importe\n30/01/2026;Recibo de la luz;-1.234,56\n',
    );
    expect(readSheet(csv)).toEqual([
      ['F. Operativa', 'Concepto', 'Importe'],
      ['30/01/2026', 'Recibo de la luz', '-1.234,56'],
    ]);
  });

  it('lee un CSV en Windows-1252', () => {
    const latin1 = Uint8Array.from('Concepto\nABONO PROMOCIÓN\n', (char) => char.charCodeAt(0));
    expect(readSheet(latin1)[1]).toEqual(['ABONO PROMOCIÓN']);
  });

  it('no evalúa ni devuelve fórmulas', () => {
    const sheet = utils.aoa_to_sheet([['Importe'], [1]]);
    sheet['A2'] = { t: 'n', f: '1+1', v: 2 };
    sheet['B2'] = { t: 's', f: 'HYPERLINK("http://example.invalid")', v: 'enlace' };
    sheet['!ref'] = 'A1:B2';
    const book = utils.book_new();
    utils.book_append_sheet(book, sheet, 'Hoja1');
    const bytes = new Uint8Array(write(book, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer);

    expect(readSheet(bytes)).toEqual([
      ['Importe', null],
      [2, 'enlace'],
    ]);
  });

  it('rechaza ficheros vacíos, enormes, binarios o corruptos', () => {
    expect(code(() => readSheet(new Uint8Array()))).toBe('fichero-vacio');
    expect(code(() => readSheet(new Uint8Array(MAX_STATEMENT_BYTES + 1)))).toBe(
      'fichero-demasiado-grande',
    );
    expect(code(() => readSheet(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 1, 2])))).toBe(
      'fichero-ilegible',
    );
    // Cabecera de zip sin un libro dentro: un binario disfrazado de .xlsx.
    expect(code(() => readSheet(Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 9, 9, 9, 9])))).toBe(
      'fichero-ilegible',
    );
  });

  it('rechaza hojas con demasiadas filas', () => {
    const rows = Array.from({ length: MAX_STATEMENT_ROWS + 5 }, (_, i) => [i]);
    expect(code(() => readSheet(file('xlsx', rows)))).toBe('fichero-demasiado-grande');
  });
});

describe('readStatement', () => {
  const { readStatement } = createImportHandlers();

  it('convierte el fichero del banco en un extracto listo para revisar', async () => {
    const bytes = file('biff8');
    const statement = await readStatement({
      name: 'C:\\Descargas\\01_BS_ENERO.xls',
      bytes: bytes.buffer,
    });

    expect(statement).toMatchObject({
      fileName: '01_BS_ENERO.xls',
      profileId: 'sabadell',
      ibanLast4: '4321',
      dateFrom: '2026-01-01',
      dateTo: '2026-01-31',
      errors: [],
      balanceMismatchRows: [],
      openingBalanceCents: 100000,
    });
    expect(statement.fileSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(statement.movements).toHaveLength(SABADELL_ROWS.length);
    expect(statement.movements[5]).toMatchObject({
      opDate: '2026-01-09',
      description: 'ADEUDO RECIBO LUZ DEMO',
      amountCents: -6909,
      balanceAfterCents: 101449,
    });

    const json = JSON.stringify(statement);
    expect(json).not.toContain(SABADELL_HOLDER);
    expect(json).not.toContain(SABADELL_IBAN);
  });

  it('el mismo fichero da siempre las mismas huellas', async () => {
    const hashes = async () =>
      (await readStatement({ name: 'a.xls', bytes: file('biff8').buffer })).movements.map(
        (m) => m.dedupeHash,
      );
    expect(await hashes()).toEqual(await hashes());
  });

  it('rechaza parámetros que no son un fichero', () => {
    const bad = { name: 'a.xls', bytes: 'no soy un buffer' } as unknown as Parameters<
      typeof readStatement
    >[0];
    expect(code(() => readStatement(bad))).toBe('fichero-ilegible');
    expect(code(() => readStatement(undefined as unknown as typeof bad))).toBe('fichero-ilegible');
  });

  it('usa un nombre genérico si no llega ninguno', async () => {
    const statement = await readStatement({ name: '  ', bytes: file('xlsx').buffer });
    expect(statement.fileName).toBe('extracto');
  });
});

/** Libro de gastos con una hoja de resumen y una de mes que empieza en B1, como el real. */
function ledgerBook(options: { summary?: boolean; rows?: unknown[][] } = {}) {
  const book = utils.book_new();
  if (options.summary !== false) {
    utils.book_append_sheet(book, utils.aoa_to_sheet([['Resumen']]), '2026');
  }
  const rows = options.rows ?? [
    ['ABRIL'],
    ['INGRESSOS', null, null, null, null, 'VARIABLES'],
    ['INGRÉS', 46122, 'Nómina', 1110.7, null, 'Hogar', 46127, 'Canaletas', -13.9],
    [null, null, null, null, null, null, 'Data', 'Bombillas', -5.88],
  ];
  const month = utils.aoa_to_sheet([]);
  utils.sheet_add_aoa(month, rows, { origin: 'B1' });
  month['!ref'] = utils.encode_range({ s: { r: 0, c: 1 }, e: { r: rows.length - 1, c: 9 } });
  utils.book_append_sheet(book, month, 'Abril');
  return new Uint8Array(write(book, { bookType: 'biff8', type: 'array' }) as ArrayBuffer);
}

describe('readWorkbook', () => {
  it('lee todas las hojas con su nombre, ancladas en A1', () => {
    const sheets = readWorkbook(ledgerBook());
    expect(sheets?.map((s) => s.name)).toEqual(['2026', 'Abril']);
    expect(sheets?.[1]?.rows[1]?.slice(0, 2)).toEqual([null, 'INGRESSOS']);
  });

  it('un CSV no es un libro', () => {
    expect(readWorkbook(new TextEncoder().encode('a;b\n1;2\n'))).toBeNull();
  });

  it('rechaza ficheros vacíos o corruptos', () => {
    expect(code(() => readWorkbook(new Uint8Array()))).toBe('fichero-vacio');
    expect(code(() => readWorkbook(Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 9, 9, 9, 9])))).toBe(
      'fichero-ilegible',
    );
  });
});

describe('readImportFile', () => {
  const { readImportFile } = createImportHandlers();

  it('reconoce el libro de gastos y lo deja listo para revisar', async () => {
    const result = await readImportFile({ name: 'gastos.xls', bytes: ledgerBook().buffer });
    if (result.kind !== 'libro') throw new Error('esperaba un libro');
    expect(result.ledger).toMatchObject({
      year: 2026,
      fileName: 'gastos.xls',
      months: ['2026-04'],
    });
    expect(result.ledger.fileSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(result.ledger.movements.map((m) => [m.block, m.opDate, m.amountCents])).toEqual([
      ['INGRÉS', '2026-04-10', 111070],
      ['Hogar', '2026-04-15', -1390],
      ['Hogar', null, -588],
    ]);
  });

  it('sin hoja de resumen toma el año del nombre del fichero, y si no hay, falla', async () => {
    const book = ledgerBook({ summary: false });
    const result = await readImportFile({ name: 'despesa_2025.xls', bytes: book.buffer });
    expect(result.kind === 'libro' && result.ledger.year).toBe(2025);
    expect(code(() => readImportFile({ name: 'gastos.xls', bytes: book.buffer }))).toBe(
      'libro-sin-anio',
    );
  });

  it('un libro sin movimientos no se importa', () => {
    const empty = ledgerBook({
      rows: [['ABRIL'], ['INGRESSOS', null, null, null, null, 'VARIABLES']],
    });
    expect(code(() => readImportFile({ name: 'gastos.xls', bytes: empty.buffer }))).toBe(
      'sin-movimientos',
    );
  });

  it('lo demás se lee como un extracto', async () => {
    const result = await readImportFile({ name: 'enero.xls', bytes: file('biff8').buffer });
    expect(result.kind).toBe('extracto');
    expect(result.kind === 'extracto' && result.statement.profileId).toBe('sabadell');
  });
});
