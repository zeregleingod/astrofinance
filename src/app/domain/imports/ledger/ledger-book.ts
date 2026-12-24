import type { CategoryGroup, CategoryNames } from '../../categories/category-tree';
import type { CategoryKind } from '../../categories/category-kind';
import type { TransactionRow } from '../../reports/transaction-row';
import { cellLabel } from '../cells';

/**
 * Exportación al libro de gastos en Excel (ADR-0043): lo contrario de `parseLedger` (ADR-0037).
 * Los movimientos de un año de una cuenta se escriben con la forma del libro original: una hoja
 * de resumen con el año por nombre, una hoja por mes con dos paneles (etiqueta, fecha,
 * descripción e importe), secciones en mayúsculas (las categorías), bloques (las
 * subcategorías) con su subtotal y una plantilla. Aquí solo se decide el contenido de cada
 * celda; el fichero lo escribe el worker.
 */

/** Idiomas en que se sabe escribir (y leer) el libro. */
export type LedgerLanguage = 'ca' | 'es';

export interface BookCell {
  /** Texto, o número (importes en euros y fechas como número de serie de Excel). */
  readonly value: string | number;
  /** Fórmula sin el `=`; `value` es su resultado, para que se vea sin recalcular. */
  readonly formula?: string;
  /** Formato numérico de Excel. */
  readonly format?: string;
}

export interface BookSheet {
  readonly name: string;
  /** Ancho de cada columna en caracteres, desde la A. */
  readonly widths: readonly number[];
  /** Anclada en A1: la fila 0 es la 1 y la celda 0 es la columna A. */
  readonly rows: readonly (readonly (BookCell | null)[])[];
}

export interface LedgerBook {
  readonly fileName: string;
  /** Resumen, meses del más reciente al más antiguo y plantilla, como en el libro original. */
  readonly sheets: readonly BookSheet[];
}

export interface LedgerBookInput {
  readonly year: number;
  readonly language: LedgerLanguage;
  readonly accountName: string;
  /**
   * Todos los movimientos de la cuenta, no solo los del año: las devoluciones que llegan otro
   * año se descuentan igualmente del ingreso.
   */
  readonly transactions: readonly TransactionRow[];
  readonly categories: readonly CategoryGroup[];
}

export const AMOUNT_FORMAT = '#,##0.00" €"';
export const SUMMARY_FORMAT = '#,##0.00';
export const DATE_FORMAT = 'dd/mm/yyyy';

interface Words {
  readonly months: readonly string[];
  /** Cabeceras de los paneles: las que busca el lector. */
  readonly income: string;
  readonly variables: string;
  readonly uncategorized: string;
  readonly template: string;
  readonly templateTitle: string;
  readonly date: string;
  readonly description: string;
  readonly total: string;
  readonly fileName: string;
}

const WORDS: Readonly<Record<LedgerLanguage, Words>> = {
  ca: {
    months: [
      'Gener',
      'Febrer',
      'Març',
      'Abril',
      'Maig',
      'Juny',
      'Juliol',
      'Agost',
      'Setembre',
      'Octubre',
      'Novembre',
      'Desembre',
    ],
    income: 'INGRESSOS',
    variables: 'VARIABLES',
    uncategorized: 'Sense categoria',
    template: 'Plantilla',
    templateTitle: 'PLANTILLA_MES',
    date: 'Data',
    description: 'Descripció',
    total: 'TOTAL',
    fileName: 'despesa',
  },
  es: {
    months: [
      'Enero',
      'Febrero',
      'Marzo',
      'Abril',
      'Mayo',
      'Junio',
      'Julio',
      'Agosto',
      'Septiembre',
      'Octubre',
      'Noviembre',
      'Diciembre',
    ],
    income: 'INGRESOS',
    variables: 'VARIABLES',
    uncategorized: 'Sin categoría',
    template: 'Plantilla',
    templateTitle: 'PLANTILLA_MES',
    date: 'Fecha',
    description: 'Descripción',
    total: 'TOTAL',
    fileName: 'gastos',
  },
};

/** Columnas (0 = A) donde empiezan los paneles: B–E y G–J, como en el libro original. */
const LEFT = 1;
const RIGHT = 6;
/** Fila (0 = 1) de las cabeceras de los paneles y de la primera fila de contenido. */
const HEADER_ROW = 3;
const FIRST_ROW = 5;
const MONTH_WIDTHS = [8.5, 26.3, 10.9, 45, 12, 3, 26.3, 10.9, 45, 12];
/** Resumen: sección, bloque, un hueco, los doce meses, un hueco y el total. */
const SUMMARY_FIRST_MONTH = 4;
const SUMMARY_TOTAL = SUMMARY_FIRST_MONTH + 13;
const SUMMARY_WIDTHS = [4.2, 20.2, 23.4, 3.4, ...Array<number>(12).fill(12), 3, 13];
const UNCATEGORIZED_KEY = 'none';

/** Una fila de un bloque: un movimiento, o la parte de uno, en un mes. */
interface Line {
  readonly period: string;
  readonly blockKey: string;
  readonly date: string;
  readonly description: string;
  readonly cents: number;
  /** Las devoluciones del gasto, que van justo debajo. */
  readonly refunds: readonly Omit<Line, 'refunds' | 'period' | 'blockKey'>[];
}

interface Block {
  readonly key: string;
  readonly label: string;
}

interface Section {
  readonly header: string;
  readonly blocks: readonly Block[];
  readonly kind: CategoryKind | null;
  readonly variables: boolean;
}

interface Panel {
  readonly column: number;
  readonly header: string;
  readonly sections: readonly Section[];
}

/** Dónde ha quedado el subtotal de cada bloque en una hoja de mes, y cuánto suma. */
interface Subtotal {
  readonly cell: string;
  readonly cents: number;
}

export class LedgerBookError extends Error {
  constructor() {
    super('No hay movimientos en ese año.');
    this.name = 'LedgerBookError';
  }
}

/** Monta el libro; lanza `LedgerBookError` si la cuenta no tiene movimientos ese año. */
export function buildLedgerBook(input: LedgerBookInput): LedgerBook {
  const words = WORDS[input.language];
  const prefix = `${input.year}-`;
  const lines = linesOf(input.transactions).filter((l) => l.period.startsWith(prefix));
  if (lines.length === 0) throw new LedgerBookError();

  const panels = panelsOf(input.categories, lines, input.language);
  const lastMonth = Math.max(...lines.map((l) => Number(l.period.slice(5, 7))));
  const months: { sheet: BookSheet; subtotals: Map<string, Subtotal> }[] = [];
  for (let month = 1; month <= lastMonth; month++) {
    const period = `${prefix}${String(month).padStart(2, '0')}`;
    const name = words.months[month - 1] ?? period;
    months.push(
      monthSheet(
        name,
        name.toLocaleUpperCase(input.language),
        panels,
        lines.filter((l) => l.period === period),
        null,
      ),
    );
  }
  const template = monthSheet(words.template, words.templateTitle, panels, [], words);
  return {
    fileName: ledgerBookFileName(input),
    sheets: [
      summarySheet(input.year, words, panels, months),
      ...months.map((m) => m.sheet).reverse(),
      template.sheet,
    ],
  };
}

/** `despesa_2026_la-caixa.xlsx`: con el año, que el lector también busca en el nombre. */
export function ledgerBookFileName(
  input: Pick<LedgerBookInput, 'year' | 'language' | 'accountName'>,
): string {
  const account = input.accountName
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  const base = `${WORDS[input.language].fileName}_${input.year}`;
  return `${account ? `${base}_${account}` : base}.xlsx`;
}

/**
 * Las filas del libro: cada movimiento en su subcategoría o, si está dividido, cada parte en la
 * suya y lo que queda sin dividir en la del movimiento. Lo que un ingreso devuelve de un gasto
 * no cuenta en el ingreso: se escribe debajo del gasto, en su bloque y en su mes.
 */
function linesOf(transactions: readonly TransactionRow[]): Line[] {
  const refunded = new Map<string, number>();
  for (const t of transactions) {
    for (const r of t.refunds) {
      const key = sourceKey(r.transactionId, r.splitId);
      refunded.set(key, (refunded.get(key) ?? 0) + r.amountCents);
    }
  }
  const sorted = [...transactions].sort((a, b) => a.opDate.localeCompare(b.opDate) || a.id - b.id);
  return sorted.flatMap((t) => {
    const parts = t.splits.map((s) => ({
      categoryId: s.categoryId,
      description: s.description ? `${t.description} › ${s.description}` : t.description,
      cents: s.amountCents - (refunded.get(sourceKey(t.id, s.id)) ?? 0),
      shared: s.shared,
    }));
    const rest =
      t.amountCents -
      t.splits.reduce((sum, s) => sum + s.amountCents, 0) -
      (refunded.get(sourceKey(t.id, null)) ?? 0);
    if (t.splits.length === 0 || rest !== 0) {
      parts.unshift({
        categoryId: t.categoryId,
        description: t.description,
        cents: rest,
        shared: t.shared,
      });
    }
    // Las devoluciones van debajo de la parte compartida o, si no, de la primera.
    const anchor = parts.find((p) => p.shared && p.cents !== 0) ?? parts.find((p) => p.cents !== 0);
    return parts
      .filter((p) => p.cents !== 0)
      .map((p) => ({
        period: t.period,
        blockKey: blockKey(p.categoryId),
        date: t.opDate,
        description: p.description,
        cents: p.cents,
        refunds:
          p === anchor
            ? t.refunds.map((r) => ({
                date: r.date,
                description: r.description,
                cents: r.amountCents,
              }))
            : [],
      }));
  });
}

function sourceKey(transactionId: number, splitId: number | null): string {
  return `${transactionId}:${splitId ?? ''}`;
}

/** Bloque de una categoría; se completa al conocer el árbol (las desconocidas, sin categoría). */
function blockKey(categoryId: number | null): string {
  return categoryId === null ? UNCATEGORIZED_KEY : String(categoryId);
}

/**
 * Las secciones son las categorías principales, en su orden, con las subcategorías que tienen
 * movimientos ese año. La de «Variables» va en el panel derecho; las demás en el izquierdo, con
 * los ingresos primero y lo que no tiene categoría al final.
 */
function panelsOf(
  tree: readonly CategoryGroup[],
  lines: readonly Line[],
  language: LedgerLanguage,
): Panel[] {
  const used = new Set(lines.map((l) => l.blockKey));
  const known = new Set<string>();
  const sections: Section[] = [];
  for (const group of tree) {
    const blocks: Block[] = [];
    for (const category of [group, ...group.subcategories]) {
      const key = String(category.id);
      known.add(key);
      if (used.has(key)) blocks.push({ key, label: nameIn(category, language) });
    }
    if (blocks.length === 0) continue;
    sections.push({
      header: nameIn(group, language).toLocaleUpperCase(language),
      blocks,
      kind: group.subcategories[0]?.kind ?? null,
      variables: [group.sourceName, ...Object.values(group.translations)].some(
        (name) => cellLabel(name) === 'variables',
      ),
    });
  }
  const words = WORDS[language];
  const orphan = [...used].some((key) => !known.has(key));
  if (orphan) {
    sections.push({
      header: words.uncategorized.toLocaleUpperCase(language),
      blocks: [{ key: UNCATEGORIZED_KEY, label: words.uncategorized }],
      kind: null,
      variables: false,
    });
  }
  const left = sections.filter((s) => !s.variables);
  return [
    {
      column: LEFT,
      header: words.income,
      sections: [
        ...left.filter((s) => s.kind === 'ingreso'),
        ...left.filter((s) => s.kind !== 'ingreso'),
      ],
    },
    { column: RIGHT, header: words.variables, sections: sections.filter((s) => s.variables) },
  ];
}

/** El nombre de una categoría en el idioma del libro: su traducción o el de origen. */
function nameIn(
  category: CategoryNames & { readonly sourceLanguage: string },
  language: LedgerLanguage,
): string {
  return category.sourceLanguage === language
    ? category.sourceName
    : (category.translations[language] ?? category.sourceName);
}

/** Una hoja de mes, o la plantilla si `template` trae sus textos. */
function monthSheet(
  name: string,
  title: string,
  panels: readonly Panel[],
  lines: readonly Line[],
  template: Words | null,
): { sheet: BookSheet; subtotals: Map<string, Subtotal> } {
  const grid = new Grid();
  grid.set(1, LEFT, text(title));
  const subtotals = new Map<string, Subtotal>();
  const knownBlocks = new Set(
    panels.flatMap((p) => p.sections.flatMap((s) => s.blocks.map((b) => b.key))),
  );
  // Un movimiento de una categoría que ya no está en el árbol cuenta como sin categoría.
  const linesOf = (key: string) =>
    lines.filter((l) => (knownBlocks.has(l.blockKey) ? l.blockKey : UNCATEGORIZED_KEY) === key);

  for (const panel of panels) {
    const c = panel.column;
    grid.set(HEADER_ROW, c, text(panel.header));
    let row = FIRST_ROW;
    panel.sections.forEach((section, i) => {
      // La primera sección de cada panel (ingresos, variables) usa la cabecera del panel.
      const ownsHeader = i === 0 && (c === LEFT ? section.kind === 'ingreso' : section.variables);
      if (!ownsHeader) {
        grid.set(row, c, text(section.header));
        row += 2;
      }
      for (const block of section.blocks) {
        const first = row;
        const rows = linesOf(block.key).flatMap((l) => [l, ...l.refunds]);
        if (rows.length === 0) {
          grid.set(row, c, text(block.label));
          if (template) {
            grid.set(row, c + 1, text(template.date));
            grid.set(row, c + 2, text(template.description));
          }
          grid.set(row, c + 3, amount(0));
          row++;
        }
        for (const [index, line] of rows.entries()) {
          if (index === 0) grid.set(row, c, text(block.label));
          grid.set(row, c + 1, { value: excelSerial(line.date), format: DATE_FORMAT });
          grid.set(row, c + 2, text(line.description));
          grid.set(row, c + 3, amount(line.cents));
          row++;
        }
        const cents = rows.reduce((sum, l) => sum + l.cents, 0);
        const column = columnName(c + 3);
        grid.set(row, c + 3, {
          ...amount(cents),
          formula: `SUM(${column}${first + 1}:${column}${row})`,
        });
        subtotals.set(block.key, { cell: `${column}${row + 1}`, cents });
        row += 2;
      }
    });
  }
  return { sheet: { name, widths: MONTH_WIDTHS, rows: grid.rows() }, subtotals };
}

/** La hoja de resumen: el subtotal de cada bloque en cada mes, con fórmulas a su hoja. */
function summarySheet(
  year: number,
  words: Words,
  panels: readonly Panel[],
  months: readonly { sheet: BookSheet; subtotals: ReadonlyMap<string, Subtotal> }[],
): BookSheet {
  const grid = new Grid();
  grid.set(1, 1, { value: year });
  words.months.forEach((month, i) => grid.set(3, SUMMARY_FIRST_MONTH + i, text(month)));
  grid.set(3, SUMMARY_TOTAL, text(words.total));
  const monthColumn = (i: number) => columnName(SUMMARY_FIRST_MONTH + i);
  const first = 4;
  let row = first;
  for (const section of panels.flatMap((p) => p.sections)) {
    section.blocks.forEach((block, i) => {
      if (i === 0) grid.set(row, 1, text(section.header));
      grid.set(row, 2, text(block.label));
      let cents = 0;
      months.forEach((month, m) => {
        const subtotal = month.subtotals.get(block.key);
        if (!subtotal) return;
        cents += subtotal.cents;
        grid.set(row, SUMMARY_FIRST_MONTH + m, {
          value: subtotal.cents / 100,
          formula: `${sheetRef(month.sheet.name)}!${subtotal.cell}`,
          format: SUMMARY_FORMAT,
        });
      });
      grid.set(row, SUMMARY_TOTAL, {
        value: cents / 100,
        formula: `SUM(${monthColumn(0)}${row + 1}:${monthColumn(11)}${row + 1})`,
        format: SUMMARY_FORMAT,
      });
      row++;
    });
    row++;
  }
  const last = row - 1;
  grid.set(row, 1, text(words.total));
  let all = 0;
  months.forEach((month, m) => {
    const cents = [...month.subtotals.values()].reduce((sum, s) => sum + s.cents, 0);
    all += cents;
    const column = monthColumn(m);
    grid.set(row, SUMMARY_FIRST_MONTH + m, {
      value: cents / 100,
      formula: `SUM(${column}${first + 1}:${column}${last})`,
      format: SUMMARY_FORMAT,
    });
  });
  grid.set(row, SUMMARY_TOTAL, {
    value: all / 100,
    formula: `SUM(${monthColumn(0)}${row + 1}:${monthColumn(11)}${row + 1})`,
    format: SUMMARY_FORMAT,
  });
  return { name: String(year), widths: SUMMARY_WIDTHS, rows: grid.rows() };
}

class Grid {
  private readonly cells: (BookCell | null)[][] = [];

  set(row: number, column: number, cell: BookCell): void {
    const line = (this.cells[row] ??= []);
    line[column] = cell;
  }

  rows(): (BookCell | null)[][] {
    return Array.from(this.cells, (line) => Array.from(line ?? [], (cell) => cell ?? null));
  }
}

function text(value: string): BookCell {
  return { value };
}

function amount(cents: number): BookCell {
  return { value: cents / 100, format: AMOUNT_FORMAT };
}

/** Número de serie de Excel (sistema 1900) de una fecha ISO. */
export function excelSerial(iso: string): number {
  const [y = 0, m = 1, d = 1] = iso.split('-').map(Number);
  return (Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86_400_000;
}

/** `'Març'`: el nombre de una hoja entre comillas, para usarlo en una fórmula. */
function sheetRef(name: string): string {
  return `'${name.replace(/'/g, "''")}'`;
}

/** 0 → A, 25 → Z, 26 → AA. */
function columnName(index: number): string {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  }
  return name;
}
