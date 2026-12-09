import type { YearLine, YearReport } from './year-report';

/** Una métrica mes a mes, en céntimos. */
export interface MetricSeries {
  /** De enero a diciembre; `null` en los meses sin ningún movimiento. */
  readonly months: readonly (number | null)[];
  /** La del mes de referencia; `null` si el año no tiene movimientos. */
  readonly current: number | null;
  /** La del mes anterior al de referencia, si es del mismo año y tiene movimientos. */
  readonly previous: number | null;
}

/** El gasto de una categoría (o subcategoría) mes a mes. */
export interface SpendingMetric extends MetricSeries {
  readonly id: number;
  readonly name: string;
  readonly color: string | null;
  readonly totalCents: number;
  /** Qué parte (0–1) del gasto del mes de referencia es de esta categoría; `null` sin gasto. */
  readonly share: number | null;
}

/** El gasto de una subcategoría. */
export interface SubcategoryMetric extends SpendingMetric {
  /** Lo puesto en la categoría principal, sin subcategoría: su `id` es el de la principal. */
  readonly direct: boolean;
}

/** El gasto de una categoría principal mes a mes, con el de sus subcategorías. */
export interface CategoryMetric extends SpendingMetric {
  /** Las que tienen movimientos en el año, en su orden. */
  readonly subcategories: readonly SubcategoryMetric[];
}

/** Las métricas de un año: lo que enseña la pantalla de métricas. */
export interface YearMetrics {
  readonly year: number;
  /** Mes de referencia (0–11): el último con movimientos; `null` si no hay ninguno. */
  readonly month: number | null;
  readonly income: MetricSeries;
  /** En positivo: lo gastado, ya descontado lo devuelto. */
  readonly expense: MetricSeries;
  /** En positivo: lo apartado a ahorro. */
  readonly savings: MetricSeries;
  /** Ingresos menos gastos, sin el ahorro apartado (como el pie del resumen anual). */
  readonly balance: MetricSeries;
  /** Las categorías principales de gasto con movimientos en el año, en su orden. */
  readonly categories: readonly CategoryMetric[];
}

/**
 * Métricas del año a partir de la hoja anual: mismas reglas de signo y de traspasos, con los
 * gastos en positivo para dibujarlos. Las categorías de ingresos y de ahorro ya tienen sus
 * propias métricas y no se listan entre las categorías.
 */
export function buildYearMetrics(report: YearReport): YearMetrics {
  const withData = report.monthsWithData;
  const last = withData.lastIndexOf(true);
  const month = last >= 0 ? last : null;

  const metric = (values: readonly number[]): MetricSeries => {
    const months = values.map((v, i) => (withData[i] === true ? v : null));
    return {
      months,
      current: month === null ? null : (months[month] ?? null),
      previous: month === null || month === 0 ? null : (months[month - 1] ?? null),
    };
  };
  const positive = (values: readonly number[]) => values.map((v) => 0 - v);

  const expense = metric(positive(report.expense.months));
  const spending = (line: YearLine): SpendingMetric => {
    const values = metric(positive(line.months));
    const spent = expense.current;
    return {
      ...values,
      id: line.id,
      name: line.name,
      color: line.color,
      totalCents: 0 - line.totalCents,
      share: spent !== null && spent > 0 && values.current !== null ? values.current / spent : null,
    };
  };
  const categories = report.groups
    .filter((g) => g.kind !== 'ingreso' && g.kind !== 'ahorro' && g.count > 0)
    .map((g): CategoryMetric => ({
      ...spending(g),
      subcategories: g.lines
        .filter((l) => l.count > 0)
        .map((l): SubcategoryMetric => ({ ...spending(l), direct: l.id === g.id })),
    }));

  return {
    year: report.year,
    month,
    income: metric(report.income.months),
    expense,
    savings: metric(report.savings.months),
    balance: metric(report.balanceWithoutSavings.months),
    categories,
  };
}

/** Media de los meses con movimientos, redondeada al céntimo; `null` si no hay ninguno. */
export function averageOf(months: readonly (number | null)[]): number | null {
  const values = months.filter((v): v is number => v !== null);
  if (values.length === 0) return null;
  return Math.round(values.reduce((acc, v) => acc + v, 0) / values.length);
}

/** Qué parte de lo ingresado en el año se ha apartado a ahorro. */
export interface SavingsRate {
  /** De 0 a 1 (o más, si se aparta más de lo que entra); `null` sin ingresos. */
  readonly rate: number | null;
  readonly savedCents: number;
  readonly incomeCents: number;
}

/** La tasa de ahorro del año: lo apartado entre lo ingresado, en los meses con movimientos. */
export function savingsRate(metrics: YearMetrics): SavingsRate {
  const sum = (months: readonly (number | null)[]) =>
    months.reduce<number>((acc, v) => acc + (v ?? 0), 0);
  const savedCents = sum(metrics.savings.months);
  const incomeCents = sum(metrics.income.months);
  return { rate: incomeCents > 0 ? savedCents / incomeCents : null, savedCents, incomeCents };
}
