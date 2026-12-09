import { utils, write } from 'xlsx';

/** Número de serie de Excel de una fecha ISO. */
export function excelSerial(iso: string): number {
  const [y = 0, m = 1, d = 1] = iso.split('-').map(Number);
  return (Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86_400_000;
}

/**
 * Un libro de gastos inventado (ADR-0037), con la forma del real: hoja de resumen, hojas de mes
 * con dos paneles que empiezan en la columna B y una plantilla que no se importa.
 *
 * - Març: la hipoteca del 05/03 y un gasto de restaurante.
 * - Abril: la hipoteca sin fecha («Data»), un gasto de hogar y su Bizum de mayo, que lo devuelve.
 */
export function ledgerBookFile(name = 'despesa_2026.xls'): File {
  const book = utils.book_new();
  utils.book_append_sheet(book, utils.aoa_to_sheet([['Resumen']]), '2026');
  const month = (rows: unknown[][]) => {
    const sheet = utils.aoa_to_sheet([]);
    utils.sheet_add_aoa(sheet, rows, { origin: 'B1' });
    return sheet;
  };
  utils.book_append_sheet(
    book,
    month([
      ['MARÇ'],
      ['INGRESSOS', null, null, null, null, 'VARIABLES'],
      [null, null, null, null, null, 'Restaurants', excelSerial('2026-03-14'), 'Pai Mei', -9.75],
      ['HIPOTECA'],
      ['HIPOTECA', excelSerial('2026-03-05'), 'Transferencia hipoteca', -278.73],
    ]),
    'Març',
  );
  utils.book_append_sheet(
    book,
    month([
      ['ABRIL'],
      ['INGRESSOS', null, null, null, null, 'VARIABLES'],
      [null, null, null, null, null, 'Hogar', excelSerial('2026-04-26'), 'Bajera', -17.99],
      ['HIPOTECA', null, null, null, null, null, excelSerial('2026-05-04'), 'Bizum - Bajera', 9],
      ['HIPOTECA', 'Data', 'Transferencia hipoteca', -278.73],
    ]),
    'Abril',
  );
  utils.book_append_sheet(
    book,
    month([
      ['INGRESSOS', null, null, null, null, 'VARIABLES'],
      ['INGRÉS', 'Data', 'Nómina', 5],
    ]),
    'Plantilla',
  );
  const bytes = write(book, { bookType: 'biff8', type: 'array' }) as ArrayBuffer;
  return new File([bytes], name);
}
