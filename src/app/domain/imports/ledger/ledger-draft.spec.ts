import type { RawCell, RawSheet } from '../bank-statement';
import type { CategoryOption } from '../import-batch';
import { parseLedger, type RawWorkbookSheet } from './ledger';
import {
  createLedgerDraft,
  editLedgerDraft,
  ledgerBlockKey,
  ledgerBlocks,
  ledgerDraftErrors,
  ledgerDraftToBatch,
  matchBlockCategories,
  needsReview,
  setBlockCategory,
  summarizeLedgerDraft,
} from './ledger-draft';
import { prepareLedger, type LedgerFile } from './ledger-file';

function nth<T>(list: readonly T[], i: number): T {
  const item = list[i];
  if (item === undefined) throw new Error(`sin elemento ${i}`);
  return item;
}

function serial(iso: string): number {
  const [y = 0, m = 1, d = 1] = iso.split('-').map(Number);
  return (Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86_400_000;
}

function sheet(left: readonly (readonly RawCell[])[], right: readonly (readonly RawCell[])[]) {
  const height = Math.max(left.length, right.length);
  const pad = (row: readonly RawCell[] | undefined) => [0, 1, 2, 3].map((i) => row?.[i] ?? null);
  return Array.from({ length: height }, (_, i) => [
    null,
    ...pad(left[i]),
    null,
    ...pad(right[i]),
  ]) as RawSheet;
}

const APRIL: RawWorkbookSheet = {
  name: 'Abril',
  rows: sheet(
    [
      ['INGRESSOS'],
      ['INGRÉS', serial('2026-04-10'), 'Nómina', 1110.7],
      ['HIPOTECA'],
      ['HIPOTECA', 'Data', 'Transferencia', -278.73],
    ],
    [
      ['VARIABLES'],
      ['Hogar', serial('2026-04-15'), 'Canaletas', -13.9],
      [null, serial('2026-05-04'), 'Bizum - Canaletas', 6.95],
      ['Restaurants', serial('2026-04-11'), 'Pai Mei', -9.75],
    ],
  ),
};

function ledgerFile(sheets: readonly RawWorkbookSheet[] = [APRIL]): LedgerFile {
  return prepareLedger(parseLedger(sheets, 2026), { name: 'libro.xls', sha256: 'a'.repeat(64) });
}

const OPTIONS: readonly CategoryOption[] = [
  { id: 1, label: 'Ingresos › Nómina' },
  { id: 2, label: 'Vivienda › Hogar' },
  { id: 3, label: 'Vivienda › Hipoteca' },
  { id: 4, label: 'Ocio › Restaurantes' },
];

describe('libro de gastos: fichero preparado', () => {
  it('lleva el perfil del libro y una huella por movimiento', () => {
    const file = ledgerFile();
    expect(file).toMatchObject({ profileId: 'libro-excel', fileName: 'libro.xls', year: 2026 });
    expect(file.movements.every((m) => /^[0-9a-f]{64}$/.test(m.dedupeHash))).toBe(true);
    expect(new Set(file.movements.map((m) => m.dedupeHash)).size).toBe(file.movements.length);
  });

  it('la huella no depende de la fila: añadir filas no cambia las de los demás', () => {
    const moved: RawWorkbookSheet = {
      name: 'Abril',
      rows: [[null, 'NOTA'], [], ...APRIL.rows],
    };
    expect(ledgerFile([moved]).movements.map((m) => m.dedupeHash)).toEqual(
      ledgerFile().movements.map((m) => m.dedupeHash),
    );
  });

  it('dos movimientos idénticos de la misma hoja no comparten huella', () => {
    const twice: RawWorkbookSheet = {
      name: 'Abril',
      rows: sheet(
        [['INGRESSOS']],
        [
          ['VARIABLES'],
          ['Oci', serial('2026-04-02'), 'Cine', -8],
          [null, serial('2026-04-02'), 'Cine', -8],
        ],
      ),
    };
    const [a, b] = ledgerFile([twice]).movements;
    expect(a?.dedupeHash).not.toBe(b?.dedupeHash);
  });
});

describe('libro de gastos: bloques y categorías', () => {
  it('agrupa los movimientos por bloque, en el orden del libro', () => {
    expect(ledgerBlocks(ledgerFile().movements)).toEqual([
      {
        key: 'INGRESSOS › INGRÉS',
        section: 'INGRESSOS',
        block: 'INGRÉS',
        count: 1,
        totalCents: 111070,
      },
      {
        key: 'HIPOTECA › HIPOTECA',
        section: 'HIPOTECA',
        block: 'HIPOTECA',
        count: 1,
        totalCents: -27873,
      },
      {
        key: 'VARIABLES › Hogar',
        section: 'VARIABLES',
        block: 'Hogar',
        count: 2,
        totalCents: -695,
      },
      {
        key: 'VARIABLES › Restaurants',
        section: 'VARIABLES',
        block: 'Restaurants',
        count: 1,
        totalCents: -975,
      },
    ]);
  });

  it('usa la asociación guardada y, si no hay, la subcategoría con el mismo nombre', () => {
    const blocks = ledgerBlocks(ledgerFile().movements);
    const matched = matchBlockCategories(blocks, OPTIONS, {
      'VARIABLES › Restaurants': 4,
      // Una categoría que ya no existe no se usa.
      'INGRESSOS › INGRÉS': 99,
    });
    expect(Object.fromEntries(matched)).toEqual({
      'INGRESSOS › INGRÉS': null,
      'HIPOTECA › HIPOTECA': 3,
      'VARIABLES › Hogar': 2,
      'VARIABLES › Restaurants': 4,
    });
  });
});

describe('libro de gastos: borrador', () => {
  const categories = new Map<string, number | null>([
    ['VARIABLES › Hogar', 2],
    ['HIPOTECA › HIPOTECA', 3],
  ]);

  it('trae la categoría del bloque y deja por rellenar lo que no tiene fecha', () => {
    const rows = createLedgerDraft(ledgerFile(), new Set(), categories);
    expect(rows.map((r) => [r.description, r.date, r.categoryId, r.included])).toEqual([
      ['Nómina', '2026-04-10', null, true],
      ['Transferencia', '', 3, true],
      ['Canaletas', '2026-04-15', 2, true],
      ['Bizum - Canaletas', '2026-05-04', 2, true],
      ['Pai Mei', '2026-04-11', null, true],
    ]);
    expect(ledgerDraftErrors(nth(rows, 1))).toEqual(['date']);
    expect(summarizeLedgerDraft(rows)).toEqual({
      total: 5,
      toSave: 4,
      duplicates: 0,
      excluded: 0,
      invalid: 1,
    });
  });

  it('lo ya guardado sale como duplicado y no se puede incluir', () => {
    const file = ledgerFile();
    const saved = new Set([nth(file.movements, 0).dedupeHash]);
    const rows = editLedgerDraft(createLedgerDraft(file, saved, categories), 0, { included: true });
    expect(rows[0]).toMatchObject({ duplicate: true, included: false });
    expect(summarizeLedgerDraft(rows).duplicates).toBe(1);
  });

  it('escribir la fecha corrige la fila; descartarla también deja guardar', () => {
    const rows = createLedgerDraft(ledgerFile(), new Set(), categories);
    expect(ledgerDraftErrors(nth(editLedgerDraft(rows, 1, { date: '2026-04-05' }), 1))).toEqual([]);
    expect(ledgerDraftErrors(nth(editLedgerDraft(rows, 1, { included: false }), 1))).toEqual([]);
    expect(ledgerDraftErrors(nth(editLedgerDraft(rows, 1, { date: '2026-02-31' }), 1))).toEqual([
      'date',
    ]);
  });

  it('valida el concepto y las observaciones', () => {
    const rows = createLedgerDraft(ledgerFile(), new Set(), categories);
    const edited = editLedgerDraft(rows, 0, { description: '  ', note: 'x'.repeat(501) });
    expect(ledgerDraftErrors(nth(edited, 0))).toEqual(['description', 'note']);
  });

  it('cambiar la categoría de un bloque cambia todas sus filas', () => {
    const rows = setBlockCategory(
      createLedgerDraft(ledgerFile(), new Set(), categories),
      'VARIABLES › Hogar',
      4,
    );
    expect(rows.map((r) => r.categoryId)).toEqual([null, 3, 4, 4, null]);
  });

  it('marca para revisar lo que tiene avisos o errores', () => {
    const rows = createLedgerDraft(ledgerFile(), new Set(), categories);
    expect(rows.map(needsReview)).toEqual([false, true, false, false, false]);
  });
});

describe('libro de gastos: lote', () => {
  const categories = new Map<string, number | null>([['VARIABLES › Hogar', 2]]);

  it('convierte lo incluido en un lote con fecha imputada y devoluciones', () => {
    const file = ledgerFile();
    let rows = createLedgerDraft(file, new Set(), categories);
    rows = editLedgerDraft(rows, 1, { date: '2026-04-05' });
    rows = editLedgerDraft(rows, 0, { included: false });
    rows = editLedgerDraft(rows, 2, { description: 'Canaletas del balcón', note: 'Brico' });

    const batch = ledgerDraftToBatch(file, rows, 7);

    expect(batch).toMatchObject({
      accountId: 7,
      profileId: 'libro-excel',
      ibanLast4: null,
      fileName: 'libro.xls',
      dateFrom: '2026-04-05',
      dateTo: '2026-05-04',
      openingBalanceCents: null,
      duplicateCount: 0,
      errorCount: 0,
    });
    expect(
      batch.rows.map((r) => [
        r.opDate,
        r.bookedDate,
        r.amountCents,
        r.description,
        r.descriptionSource,
        r.categoryId,
        r.categorySource,
        r.refundOf,
      ]),
    ).toEqual([
      ['2026-04-05', null, -27873, 'Transferencia', 'banco', null, 'ninguna', null],
      ['2026-04-15', null, -1390, 'Canaletas del balcón', 'manual', 2, 'manual', null],
      ['2026-05-04', '2026-04-30', 695, 'Bizum - Canaletas', 'banco', 2, 'manual', 1],
      ['2026-04-11', null, -975, 'Pai Mei', 'banco', null, 'ninguna', null],
    ]);
    expect(batch.rows[1]).toMatchObject({
      originalDescription: 'Canaletas',
      note: 'Brico',
      valueDate: null,
      balanceAfterCents: null,
      bankReference: null,
      ruleId: null,
    });
  });

  it('una devolución cuyo gasto no se guarda queda sin vincular', () => {
    const file = ledgerFile();
    const rows = editLedgerDraft(
      editLedgerDraft(createLedgerDraft(file, new Set(), categories), 1, { included: false }),
      2,
      { included: false },
    );
    expect(ledgerDraftToBatch(file, rows, 7).rows.map((r) => r.refundOf)).toEqual([
      null,
      null,
      null,
    ]);
  });

  it('no genera el lote si queda alguna fila por corregir', () => {
    const file = ledgerFile();
    expect(() =>
      ledgerDraftToBatch(file, createLedgerDraft(file, new Set(), categories), 7),
    ).toThrow(RangeError);
  });
});

describe('libro de gastos: clave de bloque', () => {
  it('une sección y bloque', () => {
    expect(ledgerBlockKey({ section: 'VARIABLES', block: 'Hogar' })).toBe('VARIABLES › Hogar');
  });
});
