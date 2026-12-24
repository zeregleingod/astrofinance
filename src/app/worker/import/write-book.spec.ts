import type { LedgerBook } from '@domain/imports/ledger/ledger-book';
import { AMOUNT_FORMAT, DATE_FORMAT, excelSerial } from '@domain/imports/ledger/ledger-book';
import { read } from 'xlsx';
import { createImportHandlers } from './import-handlers';
import { writeLedgerBook } from './write-book';

const month = (name: string, title: string) => ({
  name,
  widths: [8.5, 26.3],
  rows: [
    [],
    [null, { value: title }],
    [],
    [null, { value: 'INGRESSOS' }, null, null, null, null, { value: 'VARIABLES' }],
    [],
    [
      null,
      { value: 'Nòmina' },
      { value: excelSerial('2026-04-10'), format: DATE_FORMAT },
      { value: 'NOMINA' },
      { value: 1500, format: AMOUNT_FORMAT },
    ],
    [null, null, null, null, { value: 1500, format: AMOUNT_FORMAT, formula: 'SUM(E6:E6)' }],
  ],
});

const BOOK: LedgerBook = {
  fileName: 'despesa_2026.xlsx',
  sheets: [
    {
      name: '2026',
      widths: [],
      rows: [
        [],
        [null, { value: 2026 }],
        [],
        [],
        [null, null, null, null, { value: 1500, formula: "'Abril'!E7" }],
      ],
    },
    month('Abril', 'ABRIL'),
  ],
};

describe('writeLedgerBook', () => {
  it('escribe un .xlsx con fórmulas, formatos y anchos', () => {
    const bytes = writeLedgerBook(BOOK);
    expect([...bytes.slice(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);
    const book = read(bytes, { type: 'array', cellFormula: true, cellNF: true, cellStyles: true });
    expect(book.SheetNames).toEqual(['2026', 'Abril']);
    const april = book.Sheets['Abril'];
    expect(april?.['E7']).toMatchObject({ t: 'n', v: 1500, f: 'SUM(E6:E6)', z: AMOUNT_FORMAT });
    expect(april?.['C6']).toMatchObject({ t: 'n', z: DATE_FORMAT });
    expect(april?.['B2']).toMatchObject({ t: 's', v: 'ABRIL' });
    expect(april?.['!cols']?.[1]?.wch).toBeCloseTo(26.3, 0);
    expect(book.Sheets['2026']?.['E5']).toMatchObject({ v: 1500, f: "'Abril'!E7" });
  });

  it('el fichero escrito se reconoce al importarlo como libro de gastos', async () => {
    const { readImportFile } = createImportHandlers();
    const bytes = writeLedgerBook(BOOK);
    const result = await readImportFile({ name: BOOK.fileName, bytes: bytes.buffer });
    if (result.kind !== 'libro') throw new Error('esperaba un libro');
    expect(result.ledger.movements.map((m) => [m.block, m.opDate, m.amountCents])).toEqual([
      ['Nòmina', '2026-04-10', 150000],
    ]);
    expect(result.ledger.mismatches).toEqual([]);
  });

  it('un concepto que empieza por = se escribe como texto, nunca como fórmula', () => {
    const evil: LedgerBook = {
      fileName: 'x',
      sheets: [
        {
          name: 'A',
          widths: [],
          rows: [[{ value: '=HYPERLINK("http://x.invalid")' }, { value: '+1' }]],
        },
      ],
    };
    const sheet = read(writeLedgerBook(evil), { type: 'array', cellFormula: true }).Sheets['A'];
    expect(sheet?.['A1']).toMatchObject({ t: 's', v: '=HYPERLINK("http://x.invalid")' });
    expect(sheet?.['A1']?.f).toBeUndefined();
    expect(sheet?.['B1']).toMatchObject({ t: 's', v: '+1' });
  });

  it('rechaza lo que no es un libro', () => {
    expect(() => writeLedgerBook({ fileName: 'x', sheets: [] })).toThrow(RangeError);
    expect(() => writeLedgerBook(undefined as unknown as LedgerBook)).toThrow(RangeError);
    const nan: LedgerBook = {
      fileName: 'x',
      sheets: [{ name: 'A', widths: [], rows: [[{ value: NaN }]] }],
    };
    expect(() => writeLedgerBook(nan)).toThrow(RangeError);
  });

  it('se ofrece por RPC', () => {
    const { writeLedgerBook: handler } = createImportHandlers();
    expect(handler(BOOK)).toBeInstanceOf(Uint8Array);
  });
});
