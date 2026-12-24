import type { BookCell, BookSheet, LedgerBook } from '@domain/imports/ledger/ledger-book';
import { utils, write, type CellObject, type WorkSheet } from 'xlsx';

/** Un libro de gastos tiene una hoja por mes, un resumen y la plantilla. */
const MAX_SHEETS = 40;
const MAX_ROWS = 20_000;
const MAX_COLUMNS = 40;

/**
 * Escribe el libro de gastos exportado (ADR-0043) como `.xlsx`: a diferencia del `.xls`, guarda
 * las fórmulas de los subtotales y del resumen. Cada fórmula lleva su resultado, así que el
 * libro se ve bien aunque quien lo abra no recalcule.
 */
export function writeLedgerBook(book: LedgerBook): Uint8Array<ArrayBuffer> {
  // Llega de otro hilo: se comprueba la forma antes de escribir nada.
  const sheets: readonly BookSheet[] = Array.isArray(book?.sheets) ? book.sheets : [];
  if (sheets.length === 0 || sheets.length > MAX_SHEETS) {
    throw new RangeError('Libro no válido.');
  }
  const workbook = utils.book_new();
  for (const sheet of sheets) {
    if (sheet.rows.length > MAX_ROWS) throw new RangeError('Libro no válido.');
    const out: WorkSheet = {};
    let lastRow = 0;
    let lastColumn = 0;
    sheet.rows.forEach((row, r) => {
      if (row.length > MAX_COLUMNS) throw new RangeError('Libro no válido.');
      row.forEach((cell, c) => {
        if (!cell) return;
        out[utils.encode_cell({ r, c })] = toCell(cell);
        lastRow = Math.max(lastRow, r);
        lastColumn = Math.max(lastColumn, c);
      });
    });
    out['!ref'] = utils.encode_range({ s: { r: 0, c: 0 }, e: { r: lastRow, c: lastColumn } });
    out['!cols'] = sheet.widths.map((wch) => ({ wch }));
    utils.book_append_sheet(workbook, out, sheet.name);
  }
  const bytes = write(workbook, {
    bookType: 'xlsx',
    type: 'array',
    compression: true,
  }) as ArrayBuffer;
  return new Uint8Array(bytes);
}

/**
 * Solo llevan fórmula las que pone el dominio (subtotales y resumen). Un texto, aunque empiece
 * por `=`, `+`, `-` o `@` (un concepto del banco), va como celda de texto: Excel no lo evalúa.
 */
function toCell(cell: BookCell): CellObject {
  const value = cell.value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new RangeError('Libro no válido.');
    return {
      t: 'n',
      v: value,
      ...(cell.format ? { z: cell.format } : {}),
      ...(cell.formula ? { f: cell.formula } : {}),
    };
  }
  return { t: 's', v: String(value) };
}
