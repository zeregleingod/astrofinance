import { isoDate } from '../../dates/period';
import { parseCents } from '../../money/parse-cents';
import type { RawCell, RawSheet } from '../bank-statement';
import { cellDate, cellLabel, cellText, textDate } from '../cells';

/**
 * Libro de gastos en Excel (ADR-0037): una hoja por mes con dos paneles de cuatro columnas
 * (etiqueta, fecha, descripción, importe), secciones en mayúsculas, bloques que son la
 * categoría y una fila de subtotal al final de cada bloque o sección.
 */

/** Perfil con el que se guardan los lotes del libro. */
export const LEDGER_PROFILE_ID = 'libro-excel';

/** Una hoja del libro, anclada en A1. */
export interface RawWorkbookSheet {
  readonly name: string;
  readonly rows: RawSheet;
}

export type LedgerIssue =
  /** Escrita a mano con un error: año de tres cifras o un día que el mes no tiene. */
  | 'fecha-corregida'
  /** Sin fecha: la de la fila anterior del bloque. */
  | 'fecha-heredada'
  /** Sin fecha legible ni fila anterior: hay que escribirla en la revisión. */
  | 'sin-fecha'
  /** Conserva el «Data» de la plantilla: hay que escribirla en la revisión. */
  | 'fecha-plantilla'
  /** A más de un mes de la hoja: seguramente día y mes cambiados. */
  | 'fecha-lejana'
  /** Medio céntimo de un gasto partido, redondeado como lo muestra Excel. */
  | 'centimo-redondeado'
  /** Sin descripción: se usa el nombre del bloque. */
  | 'sin-concepto';

export interface LedgerMovement {
  readonly sheet: string;
  /** Celda del importe, p. ej. `E21`, para señalar la fila al usuario. */
  readonly cell: string;
  /** Sección tal como está escrita (`VARIABLES`). */
  readonly section: string;
  /** Bloque tal como está escrito (`Hogar`): es lo que se asocia a una categoría. */
  readonly block: string;
  /** Mes `AAAA-MM` de la hoja. */
  readonly period: string;
  /** `null` si el libro no la da (`sin-fecha`, `fecha-plantilla`): la escribe el usuario. */
  readonly opDate: string | null;
  /**
   * Para las que no tienen fecha, el día que ese movimiento (mismo bloque y concepto, sin contar
   * cifras como `19/24`) tiene más a menudo en otros meses, llevado al mes de la hoja.
   */
  readonly suggestedDate: string | null;
  /** El día del mes de la hoja al que se imputa, si `opDate` cae fuera; si no, `null`. */
  readonly bookedDate: string | null;
  readonly amountCents: number;
  readonly description: string;
  readonly issues: readonly LedgerIssue[];
  /** Índice en `movements` del gasto que devuelve, si se propone como devolución. */
  readonly refundOf: number | null;
}

/** Subtotal de la hoja que no es la suma de sus filas. */
export interface LedgerSubtotalMismatch {
  readonly sheet: string;
  readonly cell: string;
  readonly section: string;
  readonly block: string;
  readonly sheetCents: number;
  readonly sumCents: number;
}

/** Fila con un importe que no se ha podido leer. */
export interface LedgerRowError {
  readonly sheet: string;
  readonly cell: string;
}

export interface Ledger {
  readonly year: number;
  /** Meses `AAAA-MM` con algún movimiento, en orden. */
  readonly months: readonly string[];
  /** Por hoja y, dentro de cada una, panel izquierdo y luego derecho, de arriba abajo. */
  readonly movements: readonly LedgerMovement[];
  readonly mismatches: readonly LedgerSubtotalMismatch[];
  readonly errors: readonly LedgerRowError[];
  /**
   * Idioma en que está escrito el libro (`ca` o `es`), por los nombres de sus hojas: el de las
   * categorías que se creen a partir de sus bloques.
   */
  readonly language: string;
}

const MONTHS: Readonly<Record<string, number>> = {
  gener: 1,
  febrer: 2,
  marc: 3,
  abril: 4,
  maig: 5,
  juny: 6,
  juliol: 7,
  agost: 8,
  setembre: 9,
  octubre: 10,
  novembre: 11,
  desembre: 12,
  enero: 1,
  febrero: 2,
  marzo: 3,
  mayo: 5,
  junio: 6,
  julio: 7,
  agosto: 8,
  septiembre: 9,
  noviembre: 11,
  diciembre: 12,
};

/** Meses que se escriben igual en catalán y en castellano: no dicen el idioma del libro. */
const SHARED_MONTHS = new Set(['abril', 'octubre']);
const CATALAN_MONTHS = new Set(
  Object.keys(MONTHS)
    .slice(0, 12)
    .filter((m) => !SHARED_MONTHS.has(m)),
);
const SPANISH_MONTHS = new Set(Object.keys(MONTHS).slice(12));

/** Cabeceras que marcan el inicio de cada panel (`INGRESOS` en los libros en castellano). */
const PANEL_HEADERS = new Set(['ingressos', 'ingresos', 'variables']);
const PLACEHOLDER_DATES = new Set(['data', 'fecha']);
const PLACEHOLDER_DESCRIPTIONS = new Set(['descripcio', 'descripcion', 'import']);
/** Secciones cuyos importes positivos son ingresos o ahorro, nunca devoluciones. */
const NO_REFUND_SECTIONS = new Set(['ingressos', 'ingresos', 'estalvi', 'ahorro']);
const LOOSE_DMY = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{1,4})$/;
/** Tolerancia para decidir si un importe trae fracciones de céntimo. */
const EPSILON = 1e-6;

/** ¿Es un libro de gastos? Basta una hoja de mes con las cabeceras de los dos paneles. */
export function isLedgerWorkbook(sheets: readonly RawWorkbookSheet[]): boolean {
  return sheets.some((s) => monthOf(s.name) !== null && panelColumns(s.rows).length === 2);
}

/** Año del libro: el de la hoja de resumen (`2026`) o el que aparece en el nombre del fichero. */
export function ledgerYear(sheets: readonly RawWorkbookSheet[], fileName: string): number | null {
  const summary = sheets.find((s) => /^\d{4}$/.test(s.name.trim()));
  if (summary) return Number(summary.name.trim());
  const match = /(?:^|\D)(20\d{2})(?:\D|$)/.exec(fileName);
  return match ? Number(match[1]) : null;
}

export function parseLedger(sheets: readonly RawWorkbookSheet[], year: number): Ledger {
  const movements: LedgerMovement[] = [];
  const mismatches: LedgerSubtotalMismatch[] = [];
  const errors: LedgerRowError[] = [];
  for (const sheet of sheets) {
    const month = monthOf(sheet.name);
    if (month === null) continue;
    const period = `${year}-${String(month).padStart(2, '0')}`;
    for (const column of panelColumns(sheet.rows)) {
      readPanel({ sheet, period, column, movements, mismatches, errors });
    }
  }
  const months = [...new Set(movements.map((m) => m.period))].sort();
  return {
    year,
    months,
    movements: withSuggestedDates(movements),
    mismatches,
    errors,
    language: ledgerLanguage(sheets),
  };
}

/** `es` si hay más hojas con nombre de mes en castellano que en catalán; si no, `ca`. */
function ledgerLanguage(sheets: readonly RawWorkbookSheet[]): string {
  const names = sheets.map((s) => cellLabel(s.name));
  const catalan = names.filter((n) => CATALAN_MONTHS.has(n));
  const spanish = names.filter((n) => SPANISH_MONTHS.has(n));
  return spanish.length > catalan.length ? 'es' : 'ca';
}

/** Rellena `suggestedDate` en los movimientos sin fecha a partir de los demás meses. */
function withSuggestedDates(movements: readonly LedgerMovement[]): LedgerMovement[] {
  const days = new Map<string, Map<number, number>>();
  for (const m of movements) {
    if (m.opDate === null) continue;
    const key = recurrenceKey(m);
    const counts = days.get(key) ?? new Map<number, number>();
    const day = Number(m.opDate.slice(8, 10));
    counts.set(day, (counts.get(day) ?? 0) + 1);
    days.set(key, counts);
  }
  return movements.map((m) => {
    if (m.opDate !== null) return m;
    const counts = days.get(recurrenceKey(m));
    if (!counts) return m;
    // El más repetido; a igualdad, el primero que apareció.
    const [day] = [...counts].reduce((best, entry) => (entry[1] > best[1] ? entry : best));
    return { ...m, suggestedDate: dayInPeriod(m.period, day) };
  });
}

/** Mismo bloque y concepto sin cifras: `Cetelem - Colchon - 19/24` y `… - 23/24` son el mismo. */
function recurrenceKey(m: Pick<LedgerMovement, 'block' | 'description'>): string {
  return `${cellLabel(m.block)}|${cellLabel(m.description.replace(/\d+/g, ''))}`;
}

/** El día `day` del mes o, si el mes es más corto, su último día. */
function dayInPeriod(period: string, day: number): string | null {
  const [y, m] = [Number(period.slice(0, 4)), Number(period.slice(5, 7))];
  for (let d = day; d >= 1; d--) {
    const iso = isoDate(y, m, d);
    if (iso) return iso;
  }
  return null;
}

interface PanelContext {
  readonly sheet: RawWorkbookSheet;
  readonly period: string;
  readonly column: number;
  readonly movements: LedgerMovement[];
  readonly mismatches: LedgerSubtotalMismatch[];
  readonly errors: LedgerRowError[];
}

function readPanel(ctx: PanelContext): void {
  const { sheet, period, column } = ctx;
  const amountColumn = columnName(column + 3);
  let section = '';
  let block: string | null = null;
  /** Suma sin redondear desde el último subtotal o el inicio de la sección. */
  let pending = 0;
  let pendingRows = 0;
  let lastDate: string | null = null;
  /** Gastos del bloque que aún pueden recibir devoluciones: índice y lo que queda por cubrir. */
  let refundable: { index: number; left: number }[] = [];

  sheet.rows.forEach((row, r) => {
    const label = cellText(row[column]);
    const dateCell = row[column + 1] ?? null;
    const rawDescription = cellText(row[column + 2]);
    const amountCell = row[column + 3] ?? null;
    const cell = `${amountColumn}${r + 1}`;
    const hasData = !isBlank(dateCell) || rawDescription !== '' || !isBlank(amountCell);

    if (label !== '' && !hasData) {
      if (isSectionHeader(label)) {
        section = label;
        block = null;
        pending = 0;
        pendingRows = 0;
      }
      return;
    }
    if (label !== '') {
      block = label;
      lastDate = null;
      refundable = [];
    }
    if (block === null) return;

    if (label === '' && isBlank(dateCell) && rawDescription === '') {
      const subtotal = amountValue(amountCell);
      if (subtotal !== null && pendingRows > 0) {
        const sheetCents = roundCents(subtotal);
        const sumCents = roundCents(pending);
        if (sheetCents !== sumCents) {
          ctx.mismatches.push({ sheet: sheet.name, cell, section, block, sheetCents, sumCents });
        }
      }
      pending = 0;
      pendingRows = 0;
      return;
    }

    if (isBlank(amountCell)) return;
    const value = amountValue(amountCell);
    if (value === null) {
      ctx.errors.push({ sheet: sheet.name, cell });
      return;
    }
    const amountCents = roundCents(value);
    if (amountCents === 0) return;
    pending += value;
    pendingRows++;

    const issues: LedgerIssue[] = [];
    if (Math.abs(value * 100 - Math.round(value * 100)) > EPSILON)
      issues.push('centimo-redondeado');
    const date = resolveDate(dateCell, period, lastDate);
    if (date.issue) issues.push(date.issue);
    if (date.iso !== null) lastDate = date.iso;
    if (date.iso !== null && monthDistance(date.iso, period) > 1) issues.push('fecha-lejana');
    const description = describe(rawDescription, block);
    if (description.placeholder) issues.push('sin-concepto');

    const index = ctx.movements.length;
    let refundOf: number | null = null;
    if (amountCents < 0) {
      refundable.push({ index, left: -amountCents });
    } else if (!NO_REFUND_SECTIONS.has(cellLabel(section))) {
      const target = [...refundable].reverse().find((expense) => expense.left >= amountCents);
      if (target) {
        target.left -= amountCents;
        refundOf = target.index;
      }
    }

    ctx.movements.push({
      sheet: sheet.name,
      cell,
      section,
      block,
      period,
      opDate: date.iso,
      suggestedDate: null,
      bookedDate: date.iso === null ? null : ledgerBookedDate(date.iso, period),
      amountCents,
      description: description.text,
      issues,
      refundOf,
    });
  });
}

function monthOf(sheetName: string): number | null {
  return MONTHS[cellLabel(sheetName)] ?? null;
}

/** Columnas (0 = A) donde empiezan los paneles, de izquierda a derecha. */
function panelColumns(rows: RawSheet): number[] {
  const columns = new Set<number>();
  for (const row of rows) {
    row.forEach((cell, c) => {
      if (PANEL_HEADERS.has(cellLabel(cell))) columns.add(c);
    });
  }
  return [...columns].sort((a, b) => a - b);
}

function isSectionHeader(label: string): boolean {
  return /\p{L}/u.test(label) && label === label.toLocaleUpperCase('es');
}

function isBlank(cell: RawCell): boolean {
  return cellText(cell) === '';
}

/** Importe sin redondear: número o texto es-ES. */
function amountValue(cell: RawCell): number | null {
  if (typeof cell === 'number') return Number.isFinite(cell) ? cell : null;
  const cents = parseCents(cellText(cell));
  return cents === null ? null : cents / 100;
}

/** Céntimos redondeados alejándose del cero, como Excel muestra `12,275` → `12,28`. */
function roundCents(value: number): number {
  const cents = Math.round(Math.abs(value) * 100 + EPSILON);
  return value < 0 ? -cents : cents;
}

interface ResolvedDate {
  readonly iso: string | null;
  readonly issue: LedgerIssue | null;
}

function resolveDate(cell: RawCell, period: string, lastDate: string | null): ResolvedDate {
  if (isBlank(cell)) {
    return lastDate
      ? { iso: lastDate, issue: 'fecha-heredada' }
      : { iso: null, issue: 'sin-fecha' };
  }
  const exact = typeof cell === 'number' ? cellDate(cell) : textDate(cellText(cell));
  if (exact) return { iso: exact, issue: null };
  if (PLACEHOLDER_DATES.has(cellLabel(cell))) return { iso: null, issue: 'fecha-plantilla' };
  const fixed = fixDate(cellText(cell), Number(period.slice(0, 4)));
  return fixed ? { iso: fixed, issue: 'fecha-corregida' } : { iso: null, issue: 'sin-fecha' };
}

/** `03/04/206` → año del libro; `31/04/2026` → último día de abril. */
function fixDate(text: string, year: number): string | null {
  const match = LOOSE_DMY.exec(text);
  if (!match) return null;
  const month = Number(match[2]);
  const written = Number(match[3]);
  const y = (match[3] ?? '').length === 4 && Math.abs(written - year) <= 1 ? written : year;
  for (let day = Math.min(Number(match[1]), 31); day >= 28; day--) {
    const iso = isoDate(y, month, day);
    if (iso) return iso;
  }
  return isoDate(y, month, Number(match[1]));
}

function monthDistance(iso: string, period: string): number {
  const months = (value: string) => Number(value.slice(0, 4)) * 12 + Number(value.slice(5, 7));
  return Math.abs(months(iso) - months(period));
}

/** Primer o último día del mes de la hoja si la fecha cae fuera de él; si no, `null`. */
export function ledgerBookedDate(iso: string, period: string): string | null {
  if (iso.startsWith(period)) return null;
  if (iso < period) return `${period}-01`;
  const [y, m] = [Number(period.slice(0, 4)), Number(period.slice(5, 7))];
  return isoDate(y, m, 31) ?? isoDate(y, m, 30) ?? isoDate(y, m, 29) ?? `${period}-28`;
}

/**
 * Concepto del movimiento. Los de plantilla se sustituyen por el bloque y los genéricos
 * (`Import Total`, `Part Proporcional …` a secas) lo llevan delante para entenderse fuera de él.
 */
function describe(raw: string, block: string): { text: string; placeholder: boolean } {
  const text = raw.replace(/[\s\-–·]+$/u, '').trim();
  const label = cellLabel(text);
  if (label === '' || PLACEHOLDER_DESCRIPTIONS.has(label))
    return { text: block, placeholder: true };
  const generic =
    label.startsWith('import ') || (label.startsWith('part proporcional') && !text.includes(' - '));
  return { text: generic ? `${block} · ${text}` : text, placeholder: false };
}

/** 0 → A, 25 → Z, 26 → AA. */
function columnName(index: number): string {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  }
  return name;
}
