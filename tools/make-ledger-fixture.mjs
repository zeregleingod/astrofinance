// Genera `e2e/fixtures/despesa-2026.xls`: un libro de gastos FICTICIO con la misma forma que el
// libro en Excel que importa ADR-0037 (hoja de resumen, una hoja por mes con dos paneles que
// empiezan en la columna B, secciones en mayúsculas, bloques, subtotales y una plantilla). Ningún
// dato sale de un libro real. Uso: `node tools/make-ledger-fixture.mjs`.
import { writeFileSync } from 'node:fs';
import { utils, write } from 'xlsx';

/** Número de serie de Excel de una fecha. */
const day = (month, d) => (Date.UTC(2026, month - 1, d) - Date.UTC(1899, 11, 30)) / 86_400_000;

/** Una hoja de mes: `left` y `right` son filas de [etiqueta, fecha, descripción, importe]. */
function month(title, left, right) {
  const height = Math.max(left.length, right.length);
  const rows = [[title], ['INGRESSOS', null, null, null, null, 'VARIABLES']];
  for (let i = 0; i < height; i++) {
    const pad = (row) => [0, 1, 2, 3].map((c) => row?.[c] ?? null);
    const l = pad(left[i]);
    const r = pad(right[i]);
    rows.push([...l, null, ...r]);
  }
  const sheet = utils.aoa_to_sheet([]);
  utils.sheet_add_aoa(sheet, rows, { origin: 'B1' });
  return sheet;
}

const book = utils.book_new();
utils.book_append_sheet(book, utils.aoa_to_sheet([['Resum anual']]), '2026');

utils.book_append_sheet(
  book,
  month(
    'MARÇ',
    [
      ['INGRÉS', day(3, 10), 'Nòmina', 1500],
      [null, null, null, 1500],
      ['ESTALVI'],
      ['Estalvi Caixa Demo', day(3, 1), '01 de cada mes', 100],
      [null, null, null, 100],
      ['HIPOTECA'],
      ['HIPOTECA', day(3, 5), 'Transferència hipoteca', -300],
      [null, null, null, -300],
      ['SUMINISTRAMENTS'],
      ['Comunitat de Veins', day(3, 5), 'Import Total', -40],
      [null, null, null, -40],
      ['Rebut Llum', day(3, 20), 'Import Total', -50],
      [null, null, null, -50],
    ],
    [
      ['Menjar', day(3, 7), 'Supermercat Demo', -62.3],
      [null, null, null, -62.3],
      ['Restaurants', day(3, 14), 'Restaurant Demo', -24.5],
      [null, null, null, -24.5],
      ['Roba', day(3, 21), 'Botiga Demo', -35],
      [null, null, null, -35],
    ],
  ),
  'Març',
);

utils.book_append_sheet(
  book,
  month(
    'ABRIL',
    [
      ['INGRÉS', day(4, 10), 'Nòmina', 1500],
      [null, null, null, 1500],
      ['ESTALVI'],
      ['Estalvi Caixa Demo', day(4, 1), '01 de cada mes', 100],
      [null, null, null, 100],
      ['HIPOTECA'],
      ['HIPOTECA', 'Data', 'Transferència hipoteca', -300],
      [null, null, null, -300],
      ['SUMINISTRAMENTS'],
      ['Comunitat de Veins', day(4, 5), 'Import Total', -40],
      [null, day(4, 2), 'Part Proporcional Demo', 20],
      [null, null, null, -20],
      ['Rebut Llum', day(4, 22), 'Import Total', -48],
      [null, null, null, -48],
    ],
    [
      ['Menjar', day(4, 6), 'Supermercat Demo', -58.1],
      [null, null, null, -58.1],
      ['Hogar', day(4, 26), 'Llençols Demo', -17.99],
      [null, day(5, 4), 'Bizum - Llençols Demo', 9],
      [null, null, null, -8.99],
      ['Regals', day(4, 23), 'Llibreria Demo', -21],
      [null, null, null, -21],
    ],
  ),
  'Abril',
);

utils.book_append_sheet(
  book,
  month(
    'PLANTILLA_MES',
    [['INGRÉS', 'Data', 'Descripció', 0]],
    [['Menjar', 'Data', 'Descripció', 0]],
  ),
  'Plantilla',
);

writeFileSync('e2e/fixtures/despesa-2026.xls', write(book, { bookType: 'biff8', type: 'buffer' }));
console.log('e2e/fixtures/despesa-2026.xls');
