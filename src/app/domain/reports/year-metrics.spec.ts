import { buildYearReport, type YearCategory, type YearTotalRow } from './year-report';
import { averageOf, buildYearMetrics, savingsRate } from './year-metrics';

describe('buildYearMetrics', () => {
  const categories: YearCategory[] = [
    { id: 1, parentId: null, name: 'Ingresos', kind: null, color: '#2E8B57' },
    { id: 11, parentId: 1, name: 'Nómina', kind: 'ingreso', color: null },
    { id: 2, parentId: null, name: 'Ahorro', kind: null, color: '#8C8CE0' },
    { id: 21, parentId: 2, name: 'Hucha', kind: 'ahorro', color: null },
    { id: 3, parentId: null, name: 'Vivienda', kind: null, color: '#E9675A' },
    { id: 31, parentId: 3, name: 'Hipoteca', kind: 'gasto', color: null },
    { id: 32, parentId: 3, name: 'Seguro', kind: 'gasto', color: null },
    { id: 4, parentId: null, name: 'Variables', kind: null, color: '#9C3A00' },
    { id: 41, parentId: 4, name: 'Súper', kind: 'gasto', color: null },
    { id: 5, parentId: null, name: 'Ocio', kind: null, color: '#F59E0B' },
    { id: 51, parentId: 5, name: 'Cine', kind: 'gasto', color: null },
  ];

  const row = (categoryId: number | null, month: number, totalCents: number): YearTotalRow => ({
    categoryId,
    month,
    totalCents,
    count: 1,
  });

  // Enero, febrero y abril con movimientos; marzo sin ninguno.
  const totals: YearTotalRow[] = [
    row(11, 1, 200_000),
    row(11, 2, 210_000),
    row(11, 4, 220_000),
    row(21, 1, -30_000),
    row(21, 4, -40_000),
    row(31, 1, -80_000),
    row(32, 1, -5_000),
    row(31, 2, -80_000),
    row(31, 4, -80_000),
    row(41, 1, -40_000),
    row(41, 2, -60_000),
    row(41, 4, -20_000),
  ];

  const metrics = () => buildYearMetrics(buildYearReport({ year: 2026, categories, totals }));

  it('toma como mes de referencia el último con movimientos y lo compara con el anterior', () => {
    const m = metrics();
    expect(m.year).toBe(2026);
    expect(m.month).toBe(3);
    expect(m.income.current).toBe(220_000);
    // Marzo no tiene movimientos: no hay mes anterior con el que comparar.
    expect(m.income.previous).toBeNull();
  });

  it('deja en null los meses sin movimientos', () => {
    const m = metrics();
    expect(m.income.months).toEqual([
      200_000,
      210_000,
      null,
      220_000,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
    ]);
  });

  it('da los gastos y el ahorro en positivo, y el balance sin el ahorro apartado', () => {
    const m = metrics();
    expect(m.expense.months.slice(0, 4)).toEqual([125_000, 140_000, null, 100_000]);
    expect(m.savings.months.slice(0, 4)).toEqual([30_000, 0, null, 40_000]);
    expect(m.balance.months.slice(0, 4)).toEqual([75_000, 70_000, null, 120_000]);
  });

  it('compara con el mes anterior cuando tiene movimientos', () => {
    const totalsUntilFebruary = totals.filter((t) => t.month <= 2);
    const m = buildYearMetrics(
      buildYearReport({ year: 2026, categories, totals: totalsUntilFebruary }),
    );
    expect(m.month).toBe(1);
    expect(m.expense.current).toBe(140_000);
    expect(m.expense.previous).toBe(125_000);
  });

  it('lista solo las categorías de gasto con movimientos en el año, en positivo', () => {
    const m = metrics();
    expect(m.categories.map((c) => c.name)).toEqual(['Vivienda', 'Variables']);
    const housing = m.categories[0];
    expect(housing?.id).toBe(3);
    expect(housing?.color).toBe('#E9675A');
    expect(housing?.months.slice(0, 4)).toEqual([85_000, 80_000, null, 80_000]);
    expect(housing?.totalCents).toBe(245_000);
    expect(housing?.current).toBe(80_000);
    // Del gasto de abril (100.000), 80.000 son de vivienda.
    expect(housing?.share).toBeCloseTo(0.8);
  });

  it('da de cada categoría sus subcategorías con movimientos, en su orden y en positivo', () => {
    const housing = metrics().categories.find((c) => c.id === 3);
    expect(housing?.subcategories.map((s) => s.name)).toEqual(['Hipoteca', 'Seguro']);
    const mortgage = housing?.subcategories[0];
    expect(mortgage?.months.slice(0, 4)).toEqual([80_000, 80_000, null, 80_000]);
    expect(mortgage?.totalCents).toBe(240_000);
    expect(mortgage?.current).toBe(80_000);
    // 80.000 de los 100.000 gastados en abril.
    expect(mortgage?.share).toBeCloseTo(0.8);
    expect(mortgage?.direct).toBe(false);
    // Sin movimientos en abril, el seguro vale 0 ese mes.
    expect(housing?.subcategories[1]?.current).toBe(0);
  });

  it('los movimientos puestos en la categoría principal cuentan como una subcategoría más', () => {
    const m = buildYearMetrics(
      buildYearReport({ year: 2026, categories, totals: [...totals, row(4, 4, -1_000)] }),
    );
    const variables = m.categories.find((c) => c.id === 4);
    expect(variables?.subcategories.map((s) => [s.id, s.direct])).toEqual([
      [4, true],
      [41, false],
    ]);
  });

  it('sin movimientos en el año no hay mes de referencia', () => {
    const m = buildYearMetrics(buildYearReport({ year: 2026, categories, totals: [] }));
    expect(m.month).toBeNull();
    expect(m.income.current).toBeNull();
    expect(m.income.previous).toBeNull();
    expect(m.categories).toEqual([]);
  });

  it('sin gasto en el mes de referencia, la parte de cada categoría es null', () => {
    const onlyIncome = [row(11, 5, 100_000), row(41, 2, -1_000)];
    const m = buildYearMetrics(buildYearReport({ year: 2026, categories, totals: onlyIncome }));
    expect(m.month).toBe(4);
    expect(m.categories[0]?.share).toBeNull();
  });
});

describe('averageOf', () => {
  it('promedia los meses con movimientos, en céntimos enteros', () => {
    expect(averageOf([100, null, 201, null])).toBe(151);
  });

  it('sin meses con movimientos es null', () => {
    expect(averageOf([null, null])).toBeNull();
  });
});

describe('savingsRate', () => {
  const categories: YearCategory[] = [
    { id: 1, parentId: null, name: 'Ingresos', kind: null, color: null },
    { id: 11, parentId: 1, name: 'Nómina', kind: 'ingreso', color: null },
    { id: 2, parentId: null, name: 'Ahorro', kind: null, color: null },
    { id: 21, parentId: 2, name: 'Hucha', kind: 'ahorro', color: null },
  ];
  const row = (categoryId: number, month: number, totalCents: number): YearTotalRow => ({
    categoryId,
    month,
    totalCents,
    count: 1,
  });

  it('divide lo apartado entre lo ingresado en el año', () => {
    const totals = [
      row(11, 1, 200_000),
      row(11, 2, 200_000),
      row(21, 1, -30_000),
      row(21, 2, -50_000),
    ];
    const m = buildYearMetrics(buildYearReport({ year: 2026, categories, totals }));
    expect(savingsRate(m)).toEqual({ rate: 0.2, savedCents: 80_000, incomeCents: 400_000 });
  });

  it('sin ingresos no hay tasa', () => {
    const m = buildYearMetrics(
      buildYearReport({ year: 2026, categories, totals: [row(21, 1, -30_000)] }),
    );
    expect(savingsRate(m)).toEqual({ rate: null, savedCents: 30_000, incomeCents: 0 });
  });
});
