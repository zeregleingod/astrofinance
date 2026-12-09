import {
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  untracked,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { formatCents } from '@domain/money/format-cents';
import { averageOf, type SpendingMetric } from '@domain/reports/year-metrics';
import { BarChart } from '@ui/charts/bar-chart';
import { colorAttr, toneClass } from '@ui/charts/chart-color';
import { ChartTable, type ChartTableRow } from '@ui/charts/chart-table';
import { HeatMap } from '@ui/charts/heat-map';
import {
  LineChart,
  type ChartReference,
  type ChartSeries,
  type ChartTooltip,
} from '@ui/charts/line-chart';
import { formatShare } from '@ui/charts/number-locale';
import { Swatch } from '@ui/charts/swatch';
import { CentsPipe } from '@ui/format/cents-pipe';
import { TEXTS } from '@ui/texts';
import type { CategoryView, HeatScaleView } from './chart-views';
import { MetricTile } from './metric-tile';

/** Una categoría (o subcategoría) del bloque, ya con el color con el que se dibuja. */
export interface SpendingItem extends SpendingMetric {
  readonly color: string;
  /** Empieza fuera del gráfico (se puede añadir desde su tarjeta o «Añadir»). */
  readonly startHidden?: boolean;
}

/** Lo que cambia en el bloque según enseñe categorías o subcategorías. */
export interface SpendingLabels {
  /** Título del gráfico con varias: «Gasto por categoría». */
  readonly chart: string;
  /** Tras el número de las que hay en el gráfico: «categorías». */
  readonly count: string;
  readonly add: string;
  readonly inChart: string;
  readonly chartEmpty: string;
  readonly chartEmptyHint: string;
  /** El desglose de «Apiladas» con todas en el gráfico: «Gasto total». */
  readonly breakdownAll: string;
  readonly breakdownSome: string;
}

/**
 * Tarjetas y gráfico del gasto de varias categorías (ADR-0038, ADR-0039): cada tarjeta pone o
 * quita la suya del gráfico, que se ve en líneas, apiladas o mapa de calor. Lo usa Métricas para
 * las categorías principales y para las subcategorías de una de ellas. Lo quitado del gráfico no
 * se guarda.
 */
@Component({
  selector: 'app-spending-block',
  imports: [
    BarChart,
    CentsPipe,
    ChartTable,
    HeatMap,
    LineChart,
    MatButtonModule,
    MatButtonToggleModule,
    MatIconModule,
    MatMenuModule,
    MetricTile,
    Swatch,
  ],
  templateUrl: './spending-block.html',
  styleUrl: './spending-block.scss',
})
export class SpendingBlock {
  protected readonly texts = TEXTS;
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly injector = inject(Injector);

  readonly items = input.required<readonly SpendingItem[]>();
  readonly labels = input.required<SpendingLabels>();
  readonly year = input.required<number>();
  /** El mes de referencia (0–11); `null` sin movimientos. */
  readonly month = input.required<number | null>();
  readonly previousMonth = input.required<string | null>();
  /** Todo el gasto de cada mes: para decir qué parte es de lo que se ve. */
  readonly expenseMonths = input.required<readonly (number | null)[]>();
  readonly view = input.required<CategoryView>();
  readonly heatScale = input.required<HeatScaleView>();

  readonly viewChange = output<CategoryView>();
  readonly heatScaleChange = output<HeatScaleView>();

  protected readonly months = [...TEXTS.period.monthsShort];

  /** Qué hay en el bloque: si cambia (otra categoría, otras subcategorías), se empieza de nuevo. */
  private readonly lineup = computed(() =>
    this.items()
      .map((i) => `${i.id}${i.startHidden ? '-' : ''}`)
      .join(),
  );

  /** Las quitadas del gráfico; al entrar, solo las que empiezan fuera. */
  private readonly hidden = linkedSignal<string, ReadonlySet<number>>({
    source: this.lineup,
    computation: () =>
      new Set(
        untracked(this.items)
          .filter((i) => i.startHidden)
          .map((i) => i.id),
      ),
  });

  protected readonly shown = computed(() => this.items().filter((c) => !this.hidden().has(c.id)));

  protected readonly notShown = computed(() => this.items().filter((c) => this.hidden().has(c.id)));

  /** Con una sola en el gráfico, esa. */
  protected readonly single = computed(() => {
    const shown = this.shown();
    return shown.length === 1 ? (shown[0] ?? null) : null;
  });

  protected readonly title = computed(() => {
    const single = this.single();
    return single ? `${TEXTS.metrics.categoryChartOne} ${single.name}` : this.labels().chart;
  });

  protected readonly subtitle = computed(() => {
    const t = TEXTS.metrics;
    const single = this.single();
    if (single) {
      const average = averageOf(single.months) ?? 0;
      return `${formatCents(single.totalCents)} ${t.inYear} · ${formatCents(average)} ${t.averagePerMonth}`;
    }
    const shown = this.shown();
    if (shown.length === 0) return '';
    const total = shown.reduce((acc, c) => acc + c.totalCents, 0);
    return `${shown.length} ${this.labels().count} · ${formatCents(total)} ${t.inYear} ${t.amongAll}`;
  });

  protected readonly series = computed((): ChartSeries[] =>
    this.shown().map((c) => ({
      key: String(c.id),
      name: c.name,
      color: c.color,
      values: c.months,
    })),
  );

  /** Por la que pasa el ratón o el foco (tarjeta o etiqueta del gráfico). */
  private readonly hovered = signal<string | null>(null);

  /** La serie que el gráfico resalta: solo si está en él. */
  protected readonly highlight = computed(() => {
    const key = this.hovered();
    return this.series().some((s) => s.key === key) ? key : null;
  });

  protected hover(item: SpendingItem | null): void {
    this.hovered.set(item === null ? null : String(item.id));
  }

  protected readonly reference = computed((): ChartReference | null => {
    const single = this.single();
    const average = single ? averageOf(single.months) : null;
    return average === null ? null : { label: TEXTS.metrics.averageShort, value: average };
  });

  protected readonly tooltip = computed(() => {
    const shown = this.shown();
    const single = this.single();
    const expense = this.expenseMonths();
    const t = TEXTS.metrics;
    return (i: number): ChartTooltip => {
      const spent = expense[i] ?? null;
      const shareOf = (value: number) =>
        spent !== null && spent > 0 ? formatShare(value / spent) : '—';
      if (single) {
        const value = single.months[i] ?? 0;
        const average = averageOf(single.months) ?? 0;
        const diff = value - average;
        const arrow = diff > 0 ? '▲ ' : diff < 0 ? '▼ ' : '';
        return {
          title: this.monthTitle(i),
          rows: [
            { label: single.name, value: formatCents(value), color: single.color },
            { label: t.average, value: formatCents(average) },
          ],
          footer: [
            { label: t.vsAverage, value: `${arrow}${formatCents(Math.abs(diff))}` },
            { label: t.ofMonthExpense, value: shareOf(value) },
          ],
        };
      }
      const rows = [...shown]
        .map((c) => ({ c, value: c.months[i] ?? 0 }))
        .sort((a, b) => b.value - a.value)
        .map(({ c, value }) => ({ label: c.name, value: formatCents(value), color: c.color }));
      const sum = shown.reduce((acc, c) => acc + (c.months[i] ?? 0), 0);
      return {
        title: this.monthTitle(i),
        rows,
        footer: [
          { label: t.sum, value: formatCents(sum) },
          { label: t.ofMonthExpense, value: shareOf(sum) },
        ],
      };
    };
  });

  /** En «Apiladas», el mes cuyo desglose se ve al lado; al cambiar de año, el de referencia. */
  protected readonly stackedMonth = linkedSignal(() => this.month());

  /** El desglose del mes elegido, de mayor a menor, con la diferencia con el mes anterior. */
  protected readonly breakdown = computed(() => {
    const month = this.stackedMonth();
    const shown = this.shown();
    if (month === null || shown.length === 0) return null;
    const t = TEXTS.metrics;
    const items = shown
      .map((c) => {
        const value = c.months[month] ?? 0;
        const previous = month > 0 ? (c.months[month - 1] ?? null) : null;
        const diff = previous === null ? 0 : value - previous;
        return {
          id: c.id,
          name: c.name,
          color: c.color,
          value,
          delta:
            diff === 0
              ? null
              : {
                  arrow: diff > 0 ? '▲' : '▼',
                  word: diff > 0 ? t.up : t.down,
                  amount: Math.abs(diff),
                },
        };
      })
      .sort((a, b) => b.value - a.value);
    const top = Math.max(items[0]?.value ?? 0, 1);
    const labels = this.labels();
    return {
      title: this.monthTitle(month),
      label: shown.length === this.items().length ? labels.breakdownAll : labels.breakdownSome,
      total: items.reduce((acc, i) => acc + i.value, 0),
      items: items.map((i) => ({ ...i, bar: `${(Math.max(i.value, 0) / top) * 100}%` })),
    };
  });

  /** El recuadro de un cuadro del mapa de calor: el gasto del mes frente a la media del año. */
  protected readonly heatTooltip = computed(() => {
    const shown = this.shown();
    const t = TEXTS.metrics;
    return (row: number, month: number): ChartTooltip => {
      const c = shown[row];
      const name = this.monthTitle(month);
      const title = c ? `${c.name} · ${name}` : name;
      const value = c?.months[month] ?? null;
      if (!c || value === null) {
        return { title, rows: [{ label: TEXTS.charts.noData, value: '—' }] };
      }
      const average = averageOf(c.months) ?? 0;
      const diff = value - average;
      const arrow = diff > 0 ? '▲ ' : diff < 0 ? '▼ ' : '';
      return {
        title,
        rows: [
          { label: t.expense, value: formatCents(value), color: c.color },
          { label: t.average, value: formatCents(average) },
        ],
        footer: [{ label: t.vsAverage, value: `${arrow}${formatCents(Math.abs(diff))}` }],
      };
    };
  });

  protected readonly table = computed((): ChartTableRow[] =>
    this.shown().map((c) => ({
      key: String(c.id),
      name: c.name,
      values: c.months,
      total: c.months.reduce<number>((acc, v) => acc + (v ?? 0), 0),
    })),
  );

  protected readonly colorAttr = colorAttr;
  protected readonly toneClass = toneClass;

  protected isShown(item: SpendingItem): boolean {
    return !this.hidden().has(item.id);
  }

  protected toggle(item: SpendingItem): void {
    this.setHidden(item.id, this.isShown(item));
  }

  protected add(item: SpendingItem): void {
    this.setHidden(item.id, false);
  }

  protected showAll(): void {
    this.hidden.set(new Set());
  }

  protected hideAll(): void {
    this.hidden.set(new Set(this.items().map((c) => c.id)));
  }

  /** Quita una desde su etiqueta y deja el foco en la siguiente (o en «Añadir»). */
  protected remove(item: SpendingItem, index: number): void {
    this.setHidden(item.id, true);
    afterNextRender(
      () => {
        const buttons = this.host.querySelectorAll<HTMLElement>('.pill button');
        const next = buttons[Math.min(index, buttons.length - 1)];
        (next ?? this.host.querySelector<HTMLElement>('.add-category'))?.focus();
      },
      { injector: this.injector },
    );
  }

  private setHidden(id: number, hide: boolean): void {
    this.hidden.update((current) => {
      const next = new Set(current);
      if (hide) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  /** «Noviembre de 2026». */
  private monthTitle(i: number): string {
    const name = TEXTS.period.months[i] ?? '';
    return `${name.charAt(0).toUpperCase()}${name.slice(1)}${TEXTS.period.monthYear}${this.year()}`;
  }
}
