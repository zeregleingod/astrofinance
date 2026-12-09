import {
  Component,
  ElementRef,
  afterRenderEffect,
  computed,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { formatCents } from '@domain/money/format-cents';
import { TEXTS } from '@ui/texts';
import { barPath, niceScale, rectPath, stepMonth } from './chart-geometry';
import { colorAttr, toneClass, type ChartColor } from './chart-color';
import { ChartTooltipBox, tooltipSentence, type ChartTooltip } from './chart-tooltip';
import { injectChartWidth } from './chart-width';
import type { ChartSeries } from './line-chart';
import { numberLocale } from './number-locale';

/**
 * Cómo se colocan las columnas: una junto a otra en cada mes, una encima de otra, o una sola
 * serie por encima o por debajo de cero con un color para cada lado.
 */
export type BarMode = 'grouped' | 'stacked' | 'diverging';

const HEIGHT = 280;
const TOP = 22;
const BOTTOM = 28;
/** Con grupos (años), una segunda línea bajo los meses. */
const BOTTOM_GROUPED = 46;
const LEFT = 52;
const RIGHT = 8;
/** Separación (del color de la tarjeta) entre columnas vecinas y entre tramos apilados. */
const GAP = 2;

let nextId = 0;

interface Mark {
  readonly key: string;
  /** La serie a la que pertenece, para apagarla si hay otra resaltada. */
  readonly series: string;
  readonly d: string;
  readonly color: ChartColor;
  readonly pending: boolean;
}

/** Una cifra sobre la columna de un mes. */
export interface BarLabel {
  readonly month: number;
  readonly text: string;
}

/** Un grupo de meses seguidos (un año) desde `start`, con su nombre bajo el eje. */
export interface BarGroup {
  readonly start: number;
  readonly label: string;
}

/**
 * Gráfico de columnas por meses (ADR-0039): los doce de un año o los que se indiquen, en SVG
 * propio y con la misma interacción que el de líneas: recuadro al pasar el ratón o con las
 * flechas, anunciado a los lectores de pantalla. Con `pickable`, pulsar una columna (o Intro) la
 * elige (`pick`). Los tramos `pending` (lo previsto, aún sin pagar) van más claros (ADR-0040).
 */
@Component({
  selector: 'app-bar-chart',
  imports: [ChartTooltipBox],
  templateUrl: './bar-chart.html',
  styleUrl: './bar-chart.scss',
})
export class BarChart {
  protected readonly texts = TEXTS;
  protected readonly colorAttr = colorAttr;
  protected readonly toneClass = toneClass;
  protected readonly height = HEIGHT;
  protected readonly hintId = `bar-chart-hint-${nextId++}`;

  readonly series = input.required<readonly ChartSeries[]>();
  readonly mode = input<BarMode>('grouped');
  /** Los meses, abreviados, para el eje: uno por columna. */
  readonly months = input.required<readonly string[]>();
  /** Nombre accesible del gráfico. */
  readonly label = input.required<string>();
  /** El contenido del recuadro de cada mes (0–11). */
  readonly tooltip = input.required<(month: number) => ChartTooltip>();
  /** En `diverging`, el color de los meses por debajo de cero. */
  readonly negativeColor = input<ChartColor>('negative');
  /** Si se puede elegir un mes pulsando su columna. */
  readonly pickable = input(false);
  /** El mes elegido, que se queda marcado. */
  readonly selected = input<number | null>(null);
  readonly pick = output<number>();
  /** Si un tramo es previsto (se dibuja más claro). */
  readonly pending = input<((seriesKey: string, month: number) => boolean) | null>(null);
  /** Cifras sobre algunas columnas. */
  readonly labels = input<readonly BarLabel[]>([]);
  /** Años u otros grupos de meses: su nombre bajo el eje y una raya entre uno y otro. */
  readonly groups = input<readonly BarGroup[]>([]);
  /**
   * La serie resaltada (su `key`): las demás pierden el color hasta que vuelve a `null`. Lo marca
   * la página al pasar por la leyenda o por una tarjeta de categoría.
   */
  readonly highlight = input<string | null>(null);

  protected readonly width = injectChartWidth();
  private readonly tooltipBox = viewChild('tooltipBox', { read: ElementRef<HTMLElement> });
  protected readonly active = signal<number | null>(null);

  constructor() {
    // El recuadro sigue al mes activo; se coloca aquí porque la plantilla no admite estilos.
    afterRenderEffect(() => {
      const box = this.tooltipBox()?.nativeElement;
      const x = this.activeX();
      if (box && x !== null) box.style.left = `${x}px`;
    });
  }

  private readonly dataMonths = computed(() =>
    this.months()
      .map((_, i) => i)
      .filter((i) => this.series().some((s) => (s.values[i] ?? null) !== null)),
  );

  private readonly slot = computed(
    () => (this.width() - LEFT - RIGHT) / Math.max(this.months().length, 1),
  );

  private readonly bottom = computed(() => (this.groups().length ? BOTTOM_GROUPED : BOTTOM));

  /** El centro de la columna (o del grupo) de cada mes. */
  protected readonly x = computed(() => {
    const slot = this.slot();
    return (i: number) => LEFT + slot * (i + 0.5);
  });

  /** Lo más alto y lo más bajo que hay que dibujar: en apiladas, la suma de cada mes. */
  private readonly extent = computed(() => {
    const series = this.series();
    if (this.mode() === 'stacked') {
      let max = 0;
      let min = 0;
      this.months().forEach((_, i) => {
        let up = 0;
        let down = 0;
        for (const s of series) {
          const v = s.values[i] ?? 0;
          if (v >= 0) up += v;
          else down += v;
        }
        max = Math.max(max, up);
        min = Math.min(min, down);
      });
      return { min, max };
    }
    const values = series.flatMap((s) => s.values.filter((v): v is number => v !== null));
    return {
      min: values.length ? Math.min(0, ...values) : 0,
      max: values.length ? Math.max(0, ...values) : 0,
    };
  });

  private readonly scale = computed(() => {
    const { min, max } = this.extent();
    // Abajo se deja sitio para la cifra del peor mes, que va bajo su columna.
    const low = min < 0 ? Math.min(Math.round(min * 1.3), -Math.round(max * 0.15)) : min;
    return niceScale(low, max > 0 ? Math.round(max * 1.05) : max);
  });

  protected readonly y = computed(() => {
    const { min, max } = this.scale();
    const plot = HEIGHT - TOP - this.bottom();
    return (v: number) => TOP + (plot * (max - v)) / (max - min);
  });

  protected readonly gridLeft = LEFT;
  protected readonly gridRight = computed(() => this.width() - RIGHT);
  protected readonly plotTop = TOP - 6;
  protected readonly plotHeight = computed(() => HEIGHT - this.bottom() - TOP + 6);
  /** Altura de los nombres de los meses. */
  protected readonly monthY = computed(() => HEIGHT - this.bottom() + 20);

  protected readonly ticks = computed(() => {
    const format = new Intl.NumberFormat(numberLocale(), {
      notation: 'compact',
      maximumFractionDigits: 1,
    });
    const y = this.y();
    return this.scale().ticks.map((value) => ({
      value,
      y: y(value),
      label: format.format(Math.round(value / 100)),
      zero: value === 0,
    }));
  });

  /** Los nombres de los meses; si no caben todos (unos 30 px cada uno), uno de cada tantos. */
  protected readonly xLabels = computed(() => {
    const x = this.x();
    const every = Math.max(Math.ceil(30 / this.slot()), 1);
    return this.months()
      .map((label, i) => ({ label, x: x(i), i }))
      .filter((m) => m.i % every === 0);
  });

  /** El nombre de cada grupo, al principio de su primer mes, y la raya que lo separa del anterior. */
  protected readonly groupMarks = computed(() => {
    const slot = this.slot();
    return this.groups().map((g) => ({
      key: `${g.start}-${g.label}`,
      label: g.label,
      x: LEFT + slot * g.start,
      divider: g.start > 0,
    }));
  });

  /** Las cifras de `labels`, sobre lo más alto de su columna. */
  protected readonly topLabels = computed(() => {
    const series = this.series();
    const x = this.x();
    const y = this.y();
    const stacked = this.mode() === 'stacked';
    return this.labels().map((label) => {
      const values = series.map((s) => s.values[label.month] ?? 0);
      const top = stacked
        ? values.filter((v) => v > 0).reduce((a, b) => a + b, 0)
        : Math.max(0, ...values);
      return { key: `${label.month}`, x: x(label.month), y: y(top) - 8, text: label.text };
    });
  });

  protected readonly marks = computed((): Mark[] => {
    switch (this.mode()) {
      case 'stacked':
        return this.stackedMarks();
      case 'diverging':
        return this.divergingMarks();
      default:
        return this.groupedMarks();
    }
  });

  /** En `diverging`, la cifra del mejor mes sobre su columna y la del peor (si es negativa) bajo. */
  protected readonly valueLabels = computed(() => {
    const [only] = this.series();
    if (this.mode() !== 'diverging' || !only) return [];
    const months = this.dataMonths();
    if (months.length === 0) return [];
    const value = (i: number) => only.values[i] ?? 0;
    const best = months.reduce((a, b) => (value(b) > value(a) ? b : a));
    const worst = months.reduce((a, b) => (value(b) < value(a) ? b : a));
    const y = this.y();
    const x = this.x();
    const labels = [{ key: 'best', x: x(best), y: y(Math.max(value(best), 0)) - 6, text: best }];
    if (worst !== best && value(worst) < 0) {
      labels.push({ key: 'worst', x: x(worst), y: y(value(worst)) + 14, text: worst });
    }
    return labels.map((l) => ({ ...l, text: formatCents(value(l.text)) }));
  });

  protected readonly activeX = computed(() => {
    const month = this.active();
    return month === null ? null : this.x()(month);
  });

  protected readonly selectedX = computed(() => {
    const month = this.selected();
    return month === null ? null : this.x()(month);
  });

  protected readonly bandWidth = computed(() => Math.max(this.slot() - 4, 0));

  protected readonly tip = computed(() => {
    const month = this.active();
    return month === null ? null : this.tooltip()(month);
  });

  protected readonly tipOnLeft = computed(() => (this.activeX() ?? 0) > this.width() / 2);

  protected readonly announcement = computed(() => tooltipSentence(this.tip()));

  protected readonly hint = computed(() =>
    this.pickable() ? TEXTS.charts.pickHint : TEXTS.charts.keyboardHint,
  );

  protected onPointerMove(event: PointerEvent): void {
    const target = event.currentTarget as Element | null;
    if (!target) return;
    this.active.set(this.nearest(event.clientX - target.getBoundingClientRect().left));
  }

  protected onPointerLeave(): void {
    this.active.set(null);
  }

  protected onClick(event: MouseEvent): void {
    if (!this.pickable()) return;
    const target = event.currentTarget as Element | null;
    const month = target ? this.nearest(event.clientX - target.getBoundingClientRect().left) : null;
    if (month !== null) this.pick.emit(month);
  }

  protected onFocus(): void {
    if (this.active() === null)
      this.active.set(this.selected() ?? this.dataMonths().at(-1) ?? null);
  }

  protected onBlur(): void {
    this.active.set(null);
  }

  protected onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      this.active.set(null);
      return;
    }
    const active = this.active();
    if ((event.key === 'Enter' || event.key === ' ') && this.pickable() && active !== null) {
      event.preventDefault();
      this.pick.emit(active);
      return;
    }
    const next = stepMonth(this.dataMonths(), active, event.key);
    if (next === undefined) return;
    event.preventDefault();
    this.active.set(next);
  }

  private groupedMarks(): Mark[] {
    const series = this.series();
    const n = Math.max(series.length, 1);
    const group = Math.min(this.slot() * 0.7, n * 22);
    const bar = Math.max((group - (n - 1) * GAP) / n, 1);
    const x = this.x();
    const y = this.y();
    const base = y(0);
    return series.flatMap((s, k) =>
      s.values.flatMap((v, i) => {
        if (v === null) return [];
        const left = x(i) - group / 2 + k * (bar + GAP);
        const d = barPath(left, base, y(v), bar);
        return d
          ? [
              {
                key: `${s.key}-${i}`,
                series: s.key,
                d,
                color: s.color,
                pending: this.isPending(s, i),
              },
            ]
          : [];
      }),
    );
  }

  private stackedMarks(): Mark[] {
    const series = this.series();
    const bar = Math.min(this.slot() * 0.55, 28);
    const x = this.x();
    const y = this.y();
    const marks: Mark[] = [];
    this.months().forEach((_, i) => {
      const left = x(i) - bar / 2;
      // Cada lado se apila por separado; el último tramo de cada lado lleva la punta redonda.
      for (const sign of [1, -1]) {
        const parts = series.filter((s) => {
          const v = s.values[i] ?? 0;
          return sign > 0 ? v > 0 : v < 0;
        });
        let acc = 0;
        parts.forEach((s, k) => {
          const v = s.values[i] ?? 0;
          const from = y(acc) - (acc === 0 ? 0 : sign * GAP);
          const to = y(acc + v);
          acc += v;
          // Un tramo más fino que la separación no se ve: se salta.
          if (Math.abs(to - from) < 0.5 || sign * (from - to) <= 0) return;
          const d =
            k === parts.length - 1 ? barPath(left, from, to, bar) : rectPath(left, from, to, bar);
          if (d) {
            marks.push({
              key: `${s.key}-${i}`,
              series: s.key,
              d,
              color: s.color,
              pending: this.isPending(s, i),
            });
          }
        });
      }
    });
    return marks;
  }

  private divergingMarks(): Mark[] {
    const [only] = this.series();
    if (!only) return [];
    const bar = Math.min(this.slot() * 0.55, 28);
    const x = this.x();
    const y = this.y();
    const base = y(0);
    return only.values.flatMap((v, i) => {
      if (v === null) return [];
      const d = barPath(x(i) - bar / 2, base, y(v), bar);
      return d
        ? [
            {
              key: `${only.key}-${i}`,
              series: only.key,
              d,
              color: v < 0 ? this.negativeColor() : only.color,
              pending: this.isPending(only, i),
            },
          ]
        : [];
    });
  }

  /** Si la serie queda apagada porque hay otra resaltada. */
  protected dimmed(key: string): boolean {
    const highlight = this.highlight();
    return highlight !== null && highlight !== key;
  }

  private isPending(series: ChartSeries, month: number): boolean {
    return this.pending()?.(series.key, month) ?? false;
  }

  private nearest(px: number): number | null {
    const months = this.dataMonths();
    if (months.length === 0) return null;
    const i = Math.floor((px - LEFT) / this.slot());
    const clamped = Math.min(Math.max(i, 0), this.months().length - 1);
    return months.reduce((a, b) => (Math.abs(b - clamped) < Math.abs(a - clamped) ? b : a));
  }
}
