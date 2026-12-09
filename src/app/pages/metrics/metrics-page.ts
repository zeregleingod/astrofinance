import { Component, computed, inject, input, linkedSignal, resource } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { formatCents } from '@domain/money/format-cents';
import {
  buildYearMetrics,
  type CategoryMetric,
  type MetricSeries,
  savingsRate,
} from '@domain/reports/year-metrics';
import { AccountSelection } from '@services/accounts/account-selection';
import { DbService } from '@services/db/db-service';
import { injectYearSelection } from '@services/period/year-selection';
import { BarChart } from '@ui/charts/bar-chart';
import { SERIES_TONES } from '@ui/charts/chart-color';
import { ChartTable, type ChartTableRow } from '@ui/charts/chart-table';
import { LineChart, type ChartSeries, type ChartTooltip } from '@ui/charts/line-chart';
import { formatShare } from '@ui/charts/number-locale';
import { Swatch } from '@ui/charts/swatch';
import { EmptyState } from '@ui/empty-state/empty-state';
import { CentsPipe } from '@ui/format/cents-pipe';
import { fill } from '@ui/format/fill-text';
import { TEXTS } from '@ui/texts';
import { YearNav } from '@ui/year-nav/year-nav';
import { ChartViews, type CategoryView, type HeatScaleView, type TrendView } from './chart-views';
import { MetricTile } from './metric-tile';
import { SpendingBlock, type SpendingItem, type SpendingLabels } from './spending-block';

const INCOME_COLOR = 'income';
const EXPENSE_COLOR = 'expense';
const PRIMARY_COLOR = 'primary';
const NEGATIVE_COLOR = 'negative';
/** Para una categoría sin color propio. */
const NO_COLOR = 'outline';
/** Para la séptima subcategoría y las siguientes, cuando la paleta ya no da más. */
const OTHER_TONE = 'other';

interface Kpi {
  readonly key: string;
  readonly label: string;
  readonly metric: MetricSeries;
  readonly upIsGood: boolean;
  readonly color: string;
}

/**
 * Métricas del año (ADR-0038): los totales del último mes con movimientos frente al anterior,
 * la evolución de ingresos y gastos, el gasto de cada categoría principal, con las que se
 * quieran a la vez en el mismo gráfico, y el de las subcategorías de una de ellas (ADR-0042).
 * Al entrar se ven todas; la elección no se guarda.
 * Cada gráfico se puede ver de varias formas (ADR-0039); esa elección sí se recuerda.
 */
@Component({
  selector: 'app-metrics-page',
  imports: [
    BarChart,
    CentsPipe,
    ChartTable,
    EmptyState,
    LineChart,
    MatButtonModule,
    MatButtonToggleModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MetricTile,
    SpendingBlock,
    Swatch,
    YearNav,
  ],
  templateUrl: './metrics-page.html',
  styleUrl: './metrics-page.scss',
})
export class MetricsPage {
  protected readonly texts = TEXTS;
  protected readonly db = inject(DbService);
  protected readonly accounts = inject(AccountSelection);
  private readonly chartViews = inject(ChartViews);

  /** El tipo de gráfico de cada tarjeta. */
  protected readonly views = this.chartViews.views;

  /** `?anio=AAAA`. */
  readonly anio = input<string>();

  protected readonly selection = injectYearSelection(this.anio);

  protected readonly report = resource({
    params: () => {
      const year = this.selection.year();
      const accountId = this.accounts.accountId();
      return this.db.ready() && year !== undefined && accountId !== null
        ? { year, accountId, version: this.db.dataVersion() }
        : undefined;
    },
    loader: ({ params, abortSignal }) =>
      this.db.yearReport(params.year, params.accountId, abortSignal),
  });

  protected readonly metrics = computed(() => {
    const report = this.report.value();
    return report ? buildYearMetrics(report) : null;
  });

  /** Los meses abreviados del eje y de las tablas. */
  protected readonly months = computed(() => [...TEXTS.period.monthsShort]);

  /** El mes de referencia, en minúsculas: «noviembre». */
  protected readonly monthName = computed(() => {
    const month = this.metrics()?.month;
    return month === null || month === undefined ? '' : (TEXTS.period.months[month] ?? '');
  });

  protected readonly previousMonthName = computed(() => {
    const month = this.metrics()?.month;
    return month === null || month === undefined || month === 0
      ? null
      : (TEXTS.period.months[month - 1] ?? null);
  });

  protected readonly kpis = computed((): Kpi[] => {
    const m = this.metrics();
    if (!m) return [];
    const t = TEXTS.metrics;
    return [
      { key: 'income', label: t.income, metric: m.income, upIsGood: true, color: INCOME_COLOR },
      {
        key: 'expense',
        label: t.expense,
        metric: m.expense,
        upIsGood: false,
        color: EXPENSE_COLOR,
      },
      { key: 'savings', label: t.savings, metric: m.savings, upIsGood: true, color: PRIMARY_COLOR },
      { key: 'balance', label: t.balance, metric: m.balance, upIsGood: true, color: PRIMARY_COLOR },
    ];
  });

  /** Lo apartado frente a lo ingresado en el año; sin ingresos, nada. */
  protected readonly savings = computed(() => {
    const m = this.metrics();
    const rate = m ? savingsRate(m) : null;
    return rate && rate.rate !== null ? { ...rate, share: formatShare(rate.rate) } : null;
  });

  /** La barra de la tasa, de 0 a 100 (lo que pase de 100 se queda lleno). */
  protected readonly savingsMeter = computed(() => {
    const rate = this.savings()?.rate ?? 0;
    return `${Math.min(Math.max(rate, 0), 1) * 100}%`;
  });

  protected setTrend(view: TrendView): void {
    this.chartViews.set({ trend: view });
  }

  protected setCategories(view: CategoryView): void {
    this.chartViews.set({ categories: view });
  }

  protected setHeatScale(scale: HeatScaleView): void {
    this.chartViews.set({ heatScale: scale });
  }

  // --- Ingresos y gastos ---

  protected readonly trendSeries = computed((): ChartSeries[] => {
    const m = this.metrics();
    if (!m) return [];
    return [
      { key: 'income', name: TEXTS.metrics.income, color: INCOME_COLOR, values: m.income.months },
      {
        key: 'expense',
        name: TEXTS.metrics.expense,
        color: EXPENSE_COLOR,
        values: m.expense.months,
      },
    ];
  });

  protected readonly trendTooltip = computed(() => {
    const m = this.metrics();
    const t = TEXTS.metrics;
    return (i: number): ChartTooltip => ({
      title: this.monthTitle(i),
      rows: [
        { label: t.income, value: cents(m?.income.months[i]), color: INCOME_COLOR },
        { label: t.expense, value: cents(m?.expense.months[i]), color: EXPENSE_COLOR },
      ],
      footer: [{ label: t.balance, value: cents(m?.balance.months[i]) }],
    });
  });

  protected readonly trendSubtitle = computed(() => {
    const t = TEXTS.metrics;
    switch (this.views().trend) {
      case 'columns':
        return t.trendSubtitleColumns;
      case 'balance':
        return t.balanceSubtitle;
      default:
        return t.trendSubtitle;
    }
  });

  /** El balance de cada mes, en índigo por encima de cero y en rojo por debajo. */
  protected readonly balanceSeries = computed((): ChartSeries[] => {
    const m = this.metrics();
    if (!m) return [];
    return [
      {
        key: 'balance',
        name: TEXTS.metrics.balance,
        color: INCOME_COLOR,
        values: m.balance.months,
      },
    ];
  });

  protected readonly balanceLegend = [
    { key: 'positive', name: TEXTS.metrics.balancePositive, color: INCOME_COLOR },
    { key: 'negative', name: TEXTS.metrics.balanceNegative, color: NEGATIVE_COLOR },
  ];

  protected readonly balanceTooltip = computed(() => {
    const m = this.metrics();
    const t = TEXTS.metrics;
    return (i: number): ChartTooltip => {
      const balance = m?.balance.months[i] ?? 0;
      const arrow = balance > 0 ? '▲ ' : balance < 0 ? '▼ ' : '';
      return {
        title: this.monthTitle(i),
        rows: [
          { label: t.income, value: cents(m?.income.months[i]) },
          { label: t.expense, value: cents(m?.expense.months[i]) },
        ],
        footer: [
          {
            label: t.balance,
            value: `${arrow}${formatCents(balance)}`,
            color: balance < 0 ? NEGATIVE_COLOR : INCOME_COLOR,
          },
        ],
      };
    };
  });

  protected readonly trendTable = computed((): ChartTableRow[] => {
    const m = this.metrics();
    if (!m) return [];
    const t = TEXTS.metrics;
    return [
      row('income', t.income, m.income.months),
      row('expense', t.expense, m.expense.months),
      row('balance', t.balance, m.balance.months),
    ];
  });

  // --- Por categoría y por subcategoría (`SpendingBlock`) ---

  protected readonly categories = computed(() => this.metrics()?.categories ?? []);

  protected readonly categoryItems = computed((): SpendingItem[] =>
    this.categories().map((c) => ({ ...c, color: c.color ?? NO_COLOR })),
  );

  protected readonly categoryLabels: SpendingLabels = {
    chart: TEXTS.metrics.categoryChart,
    count: TEXTS.metrics.categoriesCount,
    add: TEXTS.metrics.addCategory,
    inChart: TEXTS.metrics.inChart,
    chartEmpty: TEXTS.metrics.chartEmpty,
    chartEmptyHint: TEXTS.metrics.chartEmptyHint,
    breakdownAll: TEXTS.metrics.breakdownAll,
    breakdownSome: TEXTS.metrics.breakdownSome,
  };

  /** La categoría cuyas subcategorías se ven: la elegida mientras exista; si no, la primera. */
  protected readonly parentId = linkedSignal<readonly CategoryMetric[], number | null>({
    source: this.categories,
    computation: (categories, previous) =>
      previous && categories.some((c) => c.id === previous.value)
        ? previous.value
        : (categories[0]?.id ?? null),
  });

  protected readonly parent = computed(
    () => this.categories().find((c) => c.id === this.parentId()) ?? null,
  );

  /**
   * Las subcategorías de la elegida, en su orden (ADR-0042). Las de una categoría suelen heredar
   * su color y no se distinguirían: las seis de más gasto en el año llevan los de la paleta, y
   * las demás, gris y empiezan fuera del gráfico.
   */
  protected readonly subcategoryItems = computed((): SpendingItem[] => {
    const subcategories = this.parent()?.subcategories ?? [];
    const rank = new Map(
      [...subcategories].sort((a, b) => b.totalCents - a.totalCents).map((s, i) => [s.id, i]),
    );
    return subcategories.map((s) => {
      const tone = SERIES_TONES[rank.get(s.id) ?? SERIES_TONES.length];
      return {
        ...s,
        name: s.direct ? TEXTS.metrics.withoutSubcategory : s.name,
        color: tone ?? OTHER_TONE,
        startHidden: tone === undefined,
      };
    });
  });

  protected readonly subcategoryLabels = computed((): SpendingLabels => {
    const t = TEXTS.metrics;
    const name = this.parent()?.name ?? '';
    return {
      chart: fill(t.subcategoryChart, { name }),
      count: t.subcategoriesCount,
      add: t.addSubcategory,
      inChart: t.subcategoriesInChart,
      chartEmpty: t.subcategoryChartEmpty,
      chartEmptyHint: t.subcategoryChartEmptyHint,
      breakdownAll: fill(t.subcategoryTotal, { name }),
      breakdownSome: t.subcategoriesSome,
    };
  });

  protected pickParent(value: string): void {
    this.parentId.set(Number(value));
  }

  protected setSubcategories(view: CategoryView): void {
    this.chartViews.set({ subcategories: view });
  }

  protected setSubHeatScale(scale: HeatScaleView): void {
    this.chartViews.set({ subHeatScale: scale });
  }

  /** «Noviembre de 2026». */
  private monthTitle(i: number): string {
    const name = TEXTS.period.months[i] ?? '';
    const year = this.metrics()?.year ?? '';
    return `${name.charAt(0).toUpperCase()}${name.slice(1)}${TEXTS.period.monthYear}${year}`;
  }
}

function cents(value: number | null | undefined): string {
  return formatCents(value ?? 0);
}

function row(key: string, name: string, values: readonly (number | null)[]): ChartTableRow {
  return { key, name, values, total: values.reduce<number>((acc, v) => acc + (v ?? 0), 0) };
}
