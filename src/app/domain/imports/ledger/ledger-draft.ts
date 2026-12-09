import { isIsoDate } from '../../dates/period';
import { cellLabel } from '../cells';
import type { DraftSummary } from '../import-draft';
import type { CategoryOption, ImportBatchInput, ImportRowInput } from '../import-batch';
import { ledgerBookedDate } from './ledger';
import type { LedgerFile, LedgerFileMovement } from './ledger-file';

const MAX_TEXT = 500;
/** Institución con la que se registra el lote: el libro no es de ningún banco. */
const LEDGER_INSTITUTION = 'Excel';

/** Un bloque del libro (`VARIABLES › Hogar`): lo que se asocia a una categoría. */
export interface LedgerBlock {
  /** Sección y bloque: identifica el bloque y es la clave con la que se recuerda su categoría. */
  readonly key: string;
  readonly section: string;
  readonly block: string;
  readonly count: number;
  readonly totalCents: number;
}

/** Fila de la revisión del libro: el movimiento leído y lo que el usuario ha cambiado. */
export interface LedgerDraftRow {
  readonly movement: LedgerFileMovement;
  /** Posición del movimiento en el libro (`LedgerFile.movements`). */
  readonly index: number;
  /** Ya está guardado (misma huella): no se puede volver a guardar. */
  readonly duplicate: boolean;
  readonly included: boolean;
  /** Fecha `AAAA-MM-DD`, o `''` si falta y hay que escribirla. */
  readonly date: string;
  readonly description: string;
  readonly categoryId: number | null;
  readonly note: string;
}

export type LedgerDraftField = 'date' | 'description' | 'note';
export type LedgerDraftEdit = Partial<
  Pick<LedgerDraftRow, 'included' | 'date' | 'description' | 'categoryId' | 'note'>
>;

export function ledgerBlockKey(movement: { readonly section: string; readonly block: string }) {
  return `${movement.section} › ${movement.block}`;
}

/** Los bloques con movimientos, en el orden en que aparecen en el libro. */
export function ledgerBlocks(movements: readonly LedgerFileMovement[]): LedgerBlock[] {
  const blocks = new Map<string, LedgerBlock>();
  for (const m of movements) {
    const key = ledgerBlockKey(m);
    const current = blocks.get(key);
    blocks.set(key, {
      key,
      section: m.section,
      block: m.block,
      count: (current?.count ?? 0) + 1,
      totalCents: (current?.totalCents ?? 0) + m.amountCents,
    });
  }
  return [...blocks.values()];
}

/**
 * La categoría de cada bloque: la que se eligió la última vez (`saved`), si aún existe, o la
 * subcategoría que se llama igual que el bloque; si no, ninguna.
 */
export function matchBlockCategories(
  blocks: readonly LedgerBlock[],
  options: readonly CategoryOption[],
  saved: Readonly<Record<string, number>>,
): Map<string, number | null> {
  const ids = new Set(options.map((o) => o.id));
  const byName = new Map(options.map((o) => [cellLabel(o.label.split('›').at(-1)), o.id]));
  return new Map(
    blocks.map((b) => {
      const remembered = saved[b.key];
      if (remembered !== undefined && ids.has(remembered)) return [b.key, remembered];
      return [b.key, byName.get(cellLabel(b.block)) ?? null];
    }),
  );
}

export function createLedgerDraft(
  file: Pick<LedgerFile, 'movements'>,
  existingHashes: ReadonlySet<string>,
  blockCategories: ReadonlyMap<string, number | null>,
): LedgerDraftRow[] {
  return file.movements.map((movement, index) => {
    const duplicate = existingHashes.has(movement.dedupeHash);
    return {
      movement,
      index,
      duplicate,
      included: !duplicate,
      date: movement.opDate ?? '',
      description: movement.description,
      categoryId: blockCategories.get(ledgerBlockKey(movement)) ?? null,
      note: '',
    };
  });
}

/** Aplica un cambio a una fila sin mutar el borrador. Un duplicado nunca pasa a incluido. */
export function editLedgerDraft(
  rows: readonly LedgerDraftRow[],
  index: number,
  edit: LedgerDraftEdit,
): LedgerDraftRow[] {
  return rows.map((row, i) =>
    i === index
      ? { ...row, ...edit, included: !row.duplicate && (edit.included ?? row.included) }
      : row,
  );
}

/** Asocia un bloque a una categoría: la reciben todas sus filas. */
export function setBlockCategory(
  rows: readonly LedgerDraftRow[],
  blockKey: string,
  categoryId: number | null,
): LedgerDraftRow[] {
  return rows.map((row) =>
    ledgerBlockKey(row.movement) === blockKey ? { ...row, categoryId } : row,
  );
}

/** Campos que impiden guardar la fila. Las filas que no se van a guardar no se validan. */
export function ledgerDraftErrors(row: LedgerDraftRow): LedgerDraftField[] {
  if (!row.included) return [];
  const errors: LedgerDraftField[] = [];
  if (!isIsoDate(row.date)) errors.push('date');
  const description = row.description.trim();
  if (description === '' || description.length > MAX_TEXT) errors.push('description');
  if (row.note.trim().length > MAX_TEXT) errors.push('note');
  return errors;
}

/** Fila que conviene mirar: se va a guardar y tiene algún aviso del libro o algún error. */
export function needsReview(row: LedgerDraftRow): boolean {
  return row.included && (row.movement.issues.length > 0 || ledgerDraftErrors(row).length > 0);
}

export function summarizeLedgerDraft(rows: readonly LedgerDraftRow[]): DraftSummary {
  const duplicates = rows.filter((row) => row.duplicate).length;
  const included = rows.filter((row) => row.included);
  const invalid = included.filter((row) => ledgerDraftErrors(row).length > 0).length;
  return {
    total: rows.length,
    toSave: included.length - invalid,
    duplicates,
    excluded: rows.length - duplicates - included.length,
    invalid,
  };
}

/**
 * Lote a confirmar, con el mismo formato que el de un extracto. Las devoluciones apuntan a la
 * posición de su gasto en el lote; si el gasto no se guarda, se quedan sin vincular. Lanza
 * `RangeError` si queda alguna fila incluida sin corregir.
 */
export function ledgerDraftToBatch(
  file: LedgerFile,
  rows: readonly LedgerDraftRow[],
  accountId: number,
): ImportBatchInput {
  const summary = summarizeLedgerDraft(rows);
  if (summary.invalid > 0) throw new RangeError('Hay movimientos con datos no válidos.');
  const included = rows.filter((row) => row.included);
  const positions = new Map(included.map((row, position) => [row.index, position]));
  const dates = included.map((row) => row.date).sort();
  return {
    accountId,
    profileId: file.profileId,
    institution: LEDGER_INSTITUTION,
    ibanLast4: null,
    fileName: file.fileName,
    fileSha256: file.fileSha256,
    dateFrom: dates[0] ?? `${file.year}-01-01`,
    dateTo: dates.at(-1) ?? `${file.year}-12-31`,
    openingBalanceCents: null,
    rows: included.map((row) => toRowInput(row, positions)),
    duplicateCount: summary.duplicates,
    errorCount: file.errors.length,
  };
}

function toRowInput(row: LedgerDraftRow, positions: ReadonlyMap<number, number>): ImportRowInput {
  const { movement } = row;
  const description = row.description.trim();
  const refundOf = movement.refundOf === null ? null : (positions.get(movement.refundOf) ?? null);
  return {
    opDate: row.date,
    valueDate: null,
    amountCents: movement.amountCents,
    balanceAfterCents: null,
    description,
    originalDescription: movement.description,
    descriptionSource: description === movement.description ? 'banco' : 'manual',
    note: row.note.trim() || null,
    bankReference: null,
    categoryId: row.categoryId,
    categorySource: row.categoryId === null ? 'ninguna' : 'manual',
    ruleId: null,
    dedupeHash: movement.dedupeHash,
    bookedDate: ledgerBookedDate(row.date, movement.period),
    refundOf,
  };
}
