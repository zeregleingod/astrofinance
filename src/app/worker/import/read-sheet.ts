import {
  MAX_STATEMENT_BYTES,
  MAX_STATEMENT_ROWS,
  StatementError,
  type RawCell,
  type RawSheet,
} from '@domain/imports/bank-statement';
import type { RawWorkbookSheet } from '@domain/imports/ledger/ledger';
import { read, utils, type WorkBook, type WorkSheet } from 'xlsx';

const XLS_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04];
/** Un libro de gastos tiene una hoja por mes, un resumen y alguna plantilla. */
const MAX_WORKBOOK_SHEETS = 40;

/**
 * Lee la primera hoja de un fichero bancario (T6.1). El fichero es entrada no confiable: se
 * limita el tamaño, el tipo se decide por el contenido y no por la extensión, y solo salen de
 * aquí textos y números (las fórmulas no se leen ni se evalúan).
 */
export function readSheet(bytes: Uint8Array): RawSheet {
  checkSize(bytes);
  let workbook: WorkBook;
  try {
    workbook = isSpreadsheet(bytes)
      ? readSpreadsheet(bytes)
      : // `raw` deja el CSV como texto: los importes y fechas es-ES los interpreta el dominio.
        read(decodeText(bytes), { type: 'string', raw: true, sheetRows: MAX_STATEMENT_ROWS + 1 });
  } catch (error) {
    if (error instanceof StatementError) throw error;
    throw new StatementError('fichero-ilegible');
  }

  const sheet = workbook.Sheets[workbook.SheetNames[0] ?? ''];
  if (!sheet) throw new StatementError('fichero-vacio');
  return toRows(utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: null }));
}

/**
 * Todas las hojas de una hoja de cálculo, con su nombre y ancladas en A1: la fila 1 y la
 * columna A son siempre la posición 0, aunque estén vacías (ADR-0037). Un CSV no es un libro:
 * devuelve `null`. Mismas defensas que `readSheet`.
 */
export function readWorkbook(bytes: Uint8Array): RawWorkbookSheet[] | null {
  checkSize(bytes);
  if (!isSpreadsheet(bytes)) return null;
  let workbook: WorkBook;
  try {
    workbook = readSpreadsheet(bytes);
  } catch {
    throw new StatementError('fichero-ilegible');
  }
  if (workbook.SheetNames.length > MAX_WORKBOOK_SHEETS) {
    throw new StatementError('fichero-demasiado-grande');
  }
  return workbook.SheetNames.map((name) => ({ name, rows: anchoredRows(workbook.Sheets[name]) }));
}

function anchoredRows(sheet: WorkSheet | undefined): RawSheet {
  const ref = sheet?.['!ref'];
  if (!sheet || !ref) return [];
  const { e } = utils.decode_range(ref);
  return toRows(
    utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      raw: true,
      defval: null,
      blankrows: true,
      range: { s: { r: 0, c: 0 }, e },
    }),
  );
}

function checkSize(bytes: Uint8Array): void {
  if (bytes.length === 0) throw new StatementError('fichero-vacio');
  if (bytes.length > MAX_STATEMENT_BYTES) throw new StatementError('fichero-demasiado-grande');
}

function readSpreadsheet(bytes: Uint8Array): WorkBook {
  return read(bytes, { type: 'array', cellFormula: false, sheetRows: MAX_STATEMENT_ROWS + 1 });
}

function toRows(rows: unknown[][]): RawSheet {
  if (rows.length > MAX_STATEMENT_ROWS) throw new StatementError('fichero-demasiado-grande');
  return rows.map((row) => row.map(toCell));
}

function isSpreadsheet(bytes: Uint8Array): boolean {
  const startsWith = (magic: readonly number[]) => magic.every((byte, i) => bytes[i] === byte);
  return startsWith(XLS_MAGIC) || startsWith(ZIP_MAGIC);
}

/** Texto de un CSV: UTF-8 o, si no lo es, Windows-1252. Un binario no es un extracto. */
function decodeText(bytes: Uint8Array): string {
  if (bytes.includes(0)) throw new StatementError('fichero-ilegible');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

function toCell(value: unknown): RawCell {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  return null;
}
