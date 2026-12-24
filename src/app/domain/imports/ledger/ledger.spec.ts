import type { RawCell, RawSheet } from '../bank-statement';
import {
  isLedgerWorkbook,
  ledgerYear,
  parseLedger,
  type LedgerMovement,
  type RawWorkbookSheet,
} from './ledger';

type PanelRow = readonly RawCell[];

/** Número de serie de Excel de una fecha ISO. */
function serial(iso: string): number {
  const [y = 0, m = 1, d = 1] = iso.split('-').map(Number);
  return (Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86_400_000;
}

/** Hoja anclada en A1 con dos paneles: B–E a la izquierda y G–J a la derecha. */
function sheet(left: readonly PanelRow[], right: readonly PanelRow[] = []): RawSheet {
  const height = Math.max(left.length, right.length);
  const pad = (row: PanelRow | undefined) => [0, 1, 2, 3].map((i) => row?.[i] ?? null);
  return Array.from({ length: height }, (_, i) => [null, ...pad(left[i]), null, ...pad(right[i])]);
}

const EMPTY: PanelRow = [];

function april(left: readonly PanelRow[], right: readonly PanelRow[] = []): RawWorkbookSheet {
  return {
    name: 'Abril',
    rows: sheet([['ABRIL'], ['INGRESSOS'], ...left], [EMPTY, ['VARIABLES'], ...right]),
  };
}

function only(sheets: readonly RawWorkbookSheet[]): LedgerMovement[] {
  return [...parseLedger(sheets, 2026).movements];
}

describe('libro de gastos: reconocimiento', () => {
  it('reconoce un libro por sus hojas de mes y sus cabeceras', () => {
    expect(isLedgerWorkbook([{ name: 'Resumen', rows: [] }, april([])])).toBe(true);
  });

  it('acepta la cabecera en castellano (INGRESOS)', () => {
    const rows = sheet([['INGRESOS']], [['VARIABLES']]);
    expect(isLedgerWorkbook([{ name: 'Enero', rows }])).toBe(true);
  });

  it('no confunde un extracto ni una hoja de mes sin las cabeceras', () => {
    expect(isLedgerWorkbook([{ name: 'Movimientos', rows: [['Fecha', 'Concepto']] }])).toBe(false);
    expect(isLedgerWorkbook([{ name: 'Gener', rows: [['INGRESSOS']] }])).toBe(false);
  });

  it('toma el año de la hoja de resumen o, si no hay, del nombre del fichero', () => {
    expect(ledgerYear([{ name: '2025', rows: [] }], 'gastos_2026.xls')).toBe(2025);
    expect(ledgerYear([april([])], 'DESPESA_PIS_2026_CONJUNTA.xls')).toBe(2026);
    expect(ledgerYear([april([])], 'gastos.xls')).toBeNull();
  });
});

describe('libro de gastos: idioma', () => {
  const named = (name: string): RawWorkbookSheet => ({ name, rows: [] });

  it('sale de los nombres de las hojas: catalán salvo que haya más meses en castellano', () => {
    expect(parseLedger([named('Gener'), named('Abril')], 2026).language).toBe('ca');
    expect(parseLedger([named('Enero'), named('Abril'), named('Octubre')], 2026).language).toBe(
      'es',
    );
    expect(parseLedger([named('Abril')], 2026).language).toBe('ca');
  });
});

describe('libro de gastos: filas', () => {
  it('lee los dos paneles con su sección y su bloque', () => {
    const movements = only([
      april(
        [
          ['INGRÉS', serial('2026-04-10'), 'Nómina', 1110.7],
          [null, null, null, 1110.7],
        ],
        [
          ['Restaurants', serial('2026-04-11'), 'Pai Mei', -9.75],
          [null, null, null, -9.75],
        ],
      ),
    ]);
    expect(movements.map((m) => [m.section, m.block, m.opDate, m.amountCents, m.cell])).toEqual([
      ['INGRESSOS', 'INGRÉS', '2026-04-10', 111070, 'E3'],
      ['VARIABLES', 'Restaurants', '2026-04-11', -975, 'J3'],
    ]);
    expect(movements[0]).toMatchObject({ sheet: 'Abril', period: '2026-04', bookedDate: null });
  });

  it('ignora las filas a cero, las vacías y las hojas que no son de mes', () => {
    const ledger = parseLedger(
      [
        { name: 'Plantilla', rows: sheet([['INGRESSOS'], ['INGRÉS', 'Data', 'Descripció', 5]]) },
        april([
          ['Estalvi N26', 'Data', 'Pagament Transfer. 05 de cada Mes', 0],
          ['Rebut Aigua', 'Data', 'Import Total', 0],
          [null, null, null, 0],
          EMPTY,
        ]),
      ],
      2026,
    );
    expect(ledger.movements).toEqual([]);
    expect(ledger.months).toEqual([]);
  });

  it('una etiqueta en mayúsculas sin datos abre sección; con datos es un bloque', () => {
    const [movement] = only([
      april([['HIPOTECA'], ['HIPOTECA', serial('2026-04-07'), 'Préstamo', -131.41]]),
    ]);
    expect(movement).toMatchObject({ section: 'HIPOTECA', block: 'HIPOTECA' });
  });

  it('las filas sin etiqueta siguen en el bloque anterior', () => {
    const movements = only([
      april([
        ['Hogar', serial('2026-04-02'), 'Flying Tiger', -3],
        [null, serial('2026-04-15'), 'Canaletas', -13.9],
      ]),
    ]);
    expect(movements.map((m) => m.block)).toEqual(['Hogar', 'Hogar']);
  });

  it('redondea los medios céntimos alejándose del cero y lo marca', () => {
    const movements = only([
      april([
        ['Hogar', serial('2026-04-21'), 'Temu', -24.55],
        [null, serial('2026-04-22'), 'Bizum - Recibido - Temu', 12.275],
        [null, serial('2026-04-22'), 'Otro', -8.995],
      ]),
    ]);
    expect(movements.map((m) => m.amountCents)).toEqual([-2455, 1228, -900]);
    expect(movements[1]?.issues).toContain('centimo-redondeado');
    expect(movements[0]?.issues).not.toContain('centimo-redondeado');
  });

  it('acepta importes escritos como texto y anota los ilegibles', () => {
    const ledger = parseLedger(
      [
        april([
          ['Hogar', serial('2026-04-02'), 'Texto', '-3,50'],
          [null, serial('2026-04-02'), 'Roto', 'mucho'],
        ]),
      ],
      2026,
    );
    expect(ledger.movements.map((m) => m.amountCents)).toEqual([-350]);
    expect(ledger.errors).toEqual([{ sheet: 'Abril', cell: 'E4' }]);
  });

  it('lista los meses con movimientos en orden', () => {
    const march: RawWorkbookSheet = {
      name: 'Març',
      rows: sheet(
        [['INGRESSOS'], ['INGRÉS', serial('2026-03-10'), 'Nómina', 1000]],
        [EMPTY, ['VARIABLES']],
      ),
    };
    const ledger = parseLedger(
      [april([['INGRÉS', serial('2026-04-10'), 'Nómina', 1000]]), march],
      2026,
    );
    expect(ledger.months).toEqual(['2026-03', '2026-04']);
  });
});

describe('libro de gastos: conceptos', () => {
  it('sin concepto usa el nombre del bloque', () => {
    const [movement] = only([april([['INGRÉS', serial('2026-04-10'), 'Descripció', 1110.7]])]);
    expect(movement).toMatchObject({ description: 'INGRÉS' });
    expect(movement?.issues).toContain('sin-concepto');
  });

  it('antepone el bloque a los conceptos genéricos', () => {
    const movements = only([
      april([
        ['Rebut Llum', serial('2026-04-27'), 'Import Total', -46.08],
        [null, serial('2026-05-04'), 'Part Proporcional Sergio', 46.08],
        ['Rebut Teléfon + Internet', serial('2026-04-07'), 'Import Movil', -16.9],
        [null, serial('2026-04-07'), 'Part Proporcional Sergio - Fibra', 12],
      ]),
    ]);
    expect(movements.map((m) => m.description)).toEqual([
      'Rebut Llum · Import Total',
      'Rebut Llum · Part Proporcional Sergio',
      'Rebut Teléfon + Internet · Import Movil',
      'Part Proporcional Sergio - Fibra',
    ]);
  });

  it('quita los guiones colgando al final', () => {
    const [, refund] = only([
      april(
        [],
        [
          ['Oci', serial('2026-04-02'), 'Cine', -20],
          [null, serial('2026-04-03'), 'Bizum - Recibido Onieva - ', 10],
        ],
      ),
    ]);
    expect(refund?.description).toBe('Bizum - Recibido Onieva');
  });
});

describe('libro de gastos: fechas', () => {
  function datesOf(rows: readonly PanelRow[]) {
    return only([april(rows)]).map((m) => ({
      op: m.opDate,
      booked: m.bookedDate,
      issues: m.issues,
    }));
  }

  it('corrige el año mal escrito y el día que no existe', () => {
    expect(
      datesOf([
        ['Hogar', '03/04/206', 'Uno', -1],
        [null, '31/04/2026', 'Dos', -1],
        [null, ' 06/04/2026', 'Tres', -1],
      ]),
    ).toEqual([
      { op: '2026-04-03', booked: null, issues: ['fecha-corregida'] },
      { op: '2026-04-30', booked: null, issues: ['fecha-corregida'] },
      { op: '2026-04-06', booked: null, issues: [] },
    ]);
  });

  it('sin fecha hereda la de la fila anterior del bloque o, si no hay, se deja por rellenar', () => {
    expect(
      datesOf([
        ['Financiacions', null, 'Sin fecha', -1],
        [null, serial('2026-04-07'), 'Con fecha', -1],
        [null, null, 'Hereda', -1],
        ['Hogar', null, 'Bloque nuevo', -1],
        [null, 'ayer', 'Ilegible', -1],
      ]).map(({ op, issues }) => [op, issues]),
    ).toEqual([
      [null, ['sin-fecha']],
      ['2026-04-07', []],
      ['2026-04-07', ['fecha-heredada']],
      [null, ['sin-fecha']],
      [null, ['sin-fecha']],
    ]);
  });

  it('el «Data» de la plantilla con importe se deja por rellenar y no se hereda', () => {
    expect(
      datesOf([
        ['HIPOTECA', 'Data', 'Transferencia', -278.73],
        [null, null, 'Préstamo', -131.41],
      ]),
    ).toEqual([
      { op: null, booked: null, issues: ['fecha-plantilla'] },
      { op: null, booked: null, issues: ['sin-fecha'] },
    ]);
  });

  it('propone para lo que no tiene fecha el día que tiene ese movimiento en otros meses', () => {
    const august: RawWorkbookSheet = {
      name: 'Agost',
      rows: sheet(
        [
          ['INGRESSOS'],
          ['Plataformes', 'Data', 'Netflix', -8.99],
          ['Financiacions', 'Data', 'Cetelem - Colchon - 23/24', -111.92],
          ['Comunitat de Veins', 'Data', 'Import Total', -40],
          ['Altres', 'Data', 'Sin historial', -5],
        ],
        [['VARIABLES']],
      ),
    };
    const ledger = parseLedger(
      [
        august,
        april([
          ['Plataformes', serial('2026-04-17'), 'Netflix', -6.99],
          ['Financiacions', serial('2026-04-07'), 'Cetelem - Colchon - 19/24', -111.92],
          ['Comunitat de Veins', serial('2026-04-05'), 'Import Total', -40],
        ]),
      ],
      2026,
    );
    expect(
      ledger.movements.filter((m) => m.sheet === 'Agost').map((m) => [m.opDate, m.suggestedDate]),
    ).toEqual([
      [null, '2026-08-17'],
      [null, '2026-08-07'],
      [null, '2026-08-05'],
      [null, null],
    ]);
    expect(ledger.movements.filter((m) => m.sheet === 'Abril').map((m) => m.suggestedDate)).toEqual(
      [null, null, null],
    );
  });

  it('propone el día más repetido y lo ajusta al largo del mes', () => {
    const month = (name: string, date: RawCell) => ({
      name,
      rows: sheet([['INGRESSOS'], ['Altres', date, 'Cuota', -10]], [['VARIABLES']]),
    });
    const ledger = parseLedger(
      [
        month('Gener', serial('2026-01-31')),
        month('Març', serial('2026-03-31')),
        month('Abril', serial('2026-04-05')),
        month('Febrer', 'Data'),
      ],
      2026,
    );
    expect(ledger.movements.find((m) => m.sheet === 'Febrer')?.suggestedDate).toBe('2026-02-28');
  });

  it('imputa al mes de la hoja lo que cae fuera, en su primer o último día', () => {
    expect(
      datesOf([
        ['Plataformes', serial('2026-03-31'), 'Yoga', -54.95],
        [null, serial('2026-05-04'), 'Bizum', 5],
      ]).map(({ op, booked }) => [op, booked]),
    ).toEqual([
      ['2026-03-31', '2026-04-01'],
      ['2026-05-04', '2026-04-30'],
    ]);
  });

  it('marca las fechas a más de un mes de la hoja', () => {
    const [far] = datesOf([['Plataformes', serial('2026-06-02'), 'Yoga', -54.95]]);
    expect(far).toEqual({ op: '2026-06-02', booked: '2026-04-30', issues: ['fecha-lejana'] });
  });
});

describe('libro de gastos: subtotales', () => {
  it('no avisa si el subtotal cuadra, también con medios céntimos', () => {
    const ledger = parseLedger(
      [
        april([
          ['Hogar', serial('2026-04-02'), 'A', -24.55],
          [null, serial('2026-04-02'), 'B', 12.275],
          [null, null, null, -12.275],
        ]),
      ],
      2026,
    );
    expect(ledger.mismatches).toEqual([]);
  });

  it('avisa del subtotal que no suma sus filas', () => {
    const ledger = parseLedger(
      [
        april(
          [],
          [
            ['Cuidado Personal', serial('2026-04-06'), 'Farmacia', -21.25],
            [null, serial('2026-04-16'), 'Peluquería', -47],
            [null, null, null, -21.25],
          ],
        ),
      ],
      2026,
    );
    expect(ledger.mismatches).toEqual([
      {
        sheet: 'Abril',
        cell: 'J5',
        section: 'VARIABLES',
        block: 'Cuidado Personal',
        sheetCents: -2125,
        sumCents: -6825,
      },
    ]);
  });

  it('el subtotal de una sección suma todos sus bloques', () => {
    const ledger = parseLedger(
      [
        april([
          ['ESTALVI'],
          ['Estalvi Caixa Futur', serial('2026-04-01'), '01 de cada Mes', 100],
          ['Estalvi CONJUNT', serial('2026-04-07'), 'Compte X', 100],
          ['Estalvi Goin', 'Data', 'Import', -16.42],
          [null, null, null, 183.58],
        ]),
      ],
      2026,
    );
    expect(ledger.mismatches).toEqual([]);
    expect(ledger.movements).toHaveLength(3);
  });
});

describe('libro de gastos: devoluciones', () => {
  it('propone como devolución el gasto anterior más cercano que pueda cubrirla', () => {
    const movements = only([
      april(
        [
          ['HIPOTECA'],
          ['HIPOTECA', serial('2026-04-01'), 'Préstamo', -131.41],
          [null, serial('2026-04-07'), 'Seguro de vida', -7.47],
          [null, serial('2026-04-02'), 'Part Proporcional Sergio', 69.09],
        ],
        [
          ['Hogar', serial('2026-04-15'), 'Canaletas', -13.9],
          [null, serial('2026-05-04'), 'Bizum - Canaletas', 6.95],
          [null, serial('2026-04-20'), 'Bombillas', -5.88],
          [null, serial('2026-05-04'), 'Bizum - Bombillas', 2.94],
        ],
      ),
    ]);
    const byDescription = (d: string) => movements.findIndex((m) => m.description === d);
    expect(movements[byDescription('HIPOTECA · Part Proporcional Sergio')]?.refundOf).toBe(
      byDescription('Préstamo'),
    );
    expect(movements[byDescription('Bizum - Canaletas')]?.refundOf).toBe(
      byDescription('Canaletas'),
    );
    expect(movements[byDescription('Bizum - Bombillas')]?.refundOf).toBe(
      byDescription('Bombillas'),
    );
  });

  it('no reparte un gasto más allá de su importe ni cruza bloques', () => {
    const movements = only([
      april(
        [],
        [
          ['Oci', serial('2026-04-02'), 'Libro', -10],
          [null, serial('2026-04-03'), 'Bizum 1', 6],
          [null, serial('2026-04-04'), 'Bizum 2', 6],
          ['Roba', serial('2026-04-05'), 'Bizum sin gasto', 5],
        ],
      ),
    ]);
    expect(movements.map((m) => m.refundOf)).toEqual([null, 0, null, null]);
  });

  it('no propone devoluciones en ingresos ni en ahorro', () => {
    const movements = only([
      april([
        ['Ingrés Extres', serial('2026-04-13'), 'Transferencia', -999],
        [null, serial('2026-04-13'), 'Rescate', 999],
        ['ESTALVI'],
        ['Estalvi Goin', serial('2026-04-05'), 'Retirada', -16.42],
        [null, serial('2026-04-06'), 'Aportación', 10],
      ]),
    ]);
    expect(movements.map((m) => m.refundOf)).toEqual([null, null, null, null]);
  });
});
