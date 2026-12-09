import {
  Component,
  ElementRef,
  afterRenderEffect,
  computed,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { formatCents } from '@domain/money/format-cents';
import { TEXTS } from '@ui/texts';
import { areaPath, linePath, niceScale, spreadLabels, stepMonth } from './chart-geometry';
import { colorAttr, toneClass, type ChartColor } from './chart-color';
import { ChartTooltipBox, tooltipSentence, type ChartTooltip } from './chart-tooltip';
import { injectChartWidth } from './chart-width';
import { numberLocale } from './number-locale';

export type { ChartTooltip, TooltipRow } from './chart-tooltip';

/** Una línea del gráfico: doce valores en céntimos, `null` en los meses sin dato. */
export interface ChartSeries {
  readonly key: string;
  readonly name: string;
  /** Un hexadecimal de categoría o un tono del tema (`chart-color.ts`). */
  readonly color: ChartColor;
  readonly values: readonly (number | null)[];
}

/** Línea horizontal de referencia (la media del año), con su nombre al final. */
export interface ChartReference {
  readonly label: string;
  readonly value: number;
}

const HEIGHT = 280;
const TOP = 16;
const BOTTOM = 28;
const LEFT = 52;
/** Sitio a la derecha para el nombre y el importe del final de cada línea. */
const LABELS_WIDTH = 160;
/** Por debajo de este ancho las etiquetas del final no caben: quedan la leyenda y el recuadro. */
const MIN_WIDTH_FOR_LABELS = 560;
const LABEL_GAP = 30;

let nextId = 0;

/**
 * Gráfico de líneas de los doce meses de un año (ADR-0038), en SVG propio. Líneas de 2 px,
 * guías finas, el nombre y el importe al final de cada línea y, al pasar el ratón o con las
 * flechas del teclado, un recuadro con el detalle del mes que también se anuncia a los lectores
 * de pantalla.
 */
@Component({
  selector: 'app-line-chart',
  imports: [ChartTooltipBox],
  templateUrl: './line-chart.html',
  styleUrl: './line-chart.scss',
})
export class LineChart {
  protected readonly texts = TEXTS;
  protected readonly colorAttr = colorAttr;
  protected readonly toneClass = toneClass;
  protected readonly height = HEIGHT;
  protected readonly hintId = `line-chart-hint-${nextId++}`;

  readonly series = input.required<readonly ChartSeries[]>();
  /** Los doce meses, abreviados, para el eje. */
  readonly months = input.required<readonly string[]>();
  /** Nombre accesible del gráfico. */
  readonly label = input.required<string>();
  readonly reference = input<ChartReference | null>(null);
  /** Relleno suave bajo la línea; solo se pinta con una única serie. */
  readonly area = input(false);
  /** El contenido del recuadro de cada mes (0–11). */
  readonly tooltip = input.required<(month: number) => ChartTooltip>();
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

  /** Meses en los que alguna línea tiene dato: los únicos que recorre el recuadro. */
  private readonly dataMonths = computed(() => {
    const months = this.months().map((_, i) => i);
    return months.filter((i) => this.series().some((s) => (s.values[i] ?? null) !== null));
  });

  protected readonly showLabels = computed(() => this.width() >= MIN_WIDTH_FOR_LABELS);

  private readonly plotRight = computed(
    () => this.width() - (this.showLabels() ? LABELS_WIDTH : 12),
  );

  protected readonly x = computed(() => {
    const count = Math.max(this.months().length - 1, 1);
    const left = LEFT + 12;
    const span = this.plotRight() - LEFT - 24;
    return (i: number) => left + (i * span) / count;
  });

  private readonly scale = computed(() => {
    const values = this.series().flatMap((s) => s.values.filter((v): v is number => v !== null));
    const reference = this.reference();
    if (reference) values.push(reference.value);
    const max = values.length ? Math.max(...values) : 0;
    const min = values.length ? Math.min(...values) : 0;
    return niceScale(min, max > 0 ? Math.round(max * 1.05) : max);
  });

  protected readonly y = computed(() => {
    const { min, max } = this.scale();
    return (v: number) => TOP + ((HEIGHT - TOP - BOTTOM) * (max - v)) / (max - min);
  });

  protected readonly baseY = computed(() => this.y()(Math.max(this.scale().min, 0)));
  protected readonly plotBottom = HEIGHT - BOTTOM;
  protected readonly plotTop = TOP;
  protected readonly gridLeft = LEFT;
  protected readonly gridRight = computed(() => this.plotRight() + 12);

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

  protected readonly xLabels = computed(() => {
    const x = this.x();
    return this.months().map((label, i) => ({ label, x: x(i) }));
  });

  private readonly points = computed(() => {
    const x = this.x();
    const y = this.y();
    return this.series().map((s) =>
      s.values.map((v, i) => (v === null ? null : { x: x(i), y: y(v) })),
    );
  });

  protected readonly lines = computed(() =>
    this.series().map((s, k) => ({
      key: s.key,
      color: s.color,
      d: linePath(this.points()[k] ?? []),
    })),
  );

  protected readonly fill = computed(() => {
    const [only] = this.series();
    if (!this.area() || this.series().length !== 1 || !only) return null;
    return { color: only.color, d: areaPath(this.points()[0] ?? [], this.baseY()) };
  });

  protected readonly referenceLine = computed(() => {
    const reference = this.reference();
    if (!reference) return null;
    const x = this.x();
    const last = Math.max(this.months().length - 1, 0);
    return { y: this.y()(reference.value), x1: x(0), x2: x(last) };
  });

  /** El último punto de cada línea, marcado aunque no se pase el ratón. */
  protected readonly ends = computed(() =>
    this.series().flatMap((s, k) => {
      const points = this.points()[k] ?? [];
      const index = lastIndex(s.values);
      const point = index === null ? null : points[index];
      return point && index !== null
        ? [
            {
              key: s.key,
              color: s.color,
              name: s.name,
              index,
              value: s.values[index] ?? 0,
              ...point,
            },
          ]
        : [];
    }),
  );

  /** Nombre e importe al final de cada línea, separados si chocan y unidos a su línea. */
  protected readonly endLabels = computed(() => {
    if (!this.showLabels()) return { lines: [], reference: null };
    const reference = this.reference();
    const referenceY = reference ? this.y()(reference.value) : null;
    const ends = this.ends();
    const wanted = [...ends.map((e) => e.y), ...(referenceY === null ? [] : [referenceY])];
    const placed = spreadLabels(wanted, LABEL_GAP, TOP + 6, HEIGHT - BOTTOM - 14);
    // Junto al último mes con dato de cualquier línea: en el año en curso, sobre los meses vacíos.
    const lastMonth = Math.max(0, ...ends.map((e) => e.index));
    // Si alguna etiqueta se ha tenido que mover, se dejan unos píxeles para las guías.
    const moved = ends.some(
      (e, k) => e.index !== lastMonth || Math.abs((placed[k] ?? e.y) - e.y) > 3,
    );
    const labelX = this.x()(lastMonth) + (moved ? 32 : 14);
    const lines = ends.map((e, k) => {
      const y = placed[k] ?? e.y;
      const leader = e.index !== lastMonth || Math.abs(y - e.y) > 3;
      return {
        key: e.key,
        name: e.name,
        value: formatCents(e.value),
        x: labelX,
        y,
        leader: leader ? `M${e.x + 7},${e.y}L${labelX - 4},${y}` : null,
      };
    });
    const referenceLabel =
      reference && referenceY !== null
        ? {
            label: `${reference.label} ${formatCents(reference.value)}`,
            x: labelX,
            y: placed.at(-1) ?? referenceY,
          }
        : null;
    return { lines, reference: referenceLabel };
  });

  protected readonly activeDots = computed(() => {
    const month = this.active();
    if (month === null) return [];
    return this.series().flatMap((s, k) => {
      const point = this.points()[k]?.[month];
      return point ? [{ key: s.key, color: s.color, ...point }] : [];
    });
  });

  protected readonly activeX = computed(() => {
    const month = this.active();
    return month === null ? null : this.x()(month);
  });

  protected readonly tip = computed(() => {
    const month = this.active();
    return month === null ? null : this.tooltip()(month);
  });

  /** El recuadro va a la derecha del mes o, pasada la mitad, a su izquierda. */
  protected readonly tipOnLeft = computed(() => (this.activeX() ?? 0) > this.width() / 2);

  /** Lo mismo que el recuadro, en una frase para los lectores de pantalla. */
  protected readonly announcement = computed(() => {
    return tooltipSentence(this.tip());
  });

  /** Si la serie queda apagada porque hay otra resaltada. */
  protected dimmed(key: string): boolean {
    const highlight = this.highlight();
    return highlight !== null && highlight !== key;
  }

  protected onPointerMove(event: PointerEvent): void {
    const target = event.currentTarget as Element | null;
    if (!target) return;
    const left = target.getBoundingClientRect().left;
    this.active.set(this.nearest(event.clientX - left));
  }

  protected onPointerLeave(): void {
    this.active.set(null);
  }

  protected onFocus(): void {
    if (this.active() === null) this.active.set(this.dataMonths().at(-1) ?? null);
  }

  protected onBlur(): void {
    this.active.set(null);
  }

  protected onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      this.active.set(null);
      return;
    }
    const next = stepMonth(this.dataMonths(), this.active(), event.key);
    if (next === undefined) return;
    event.preventDefault();
    this.active.set(next);
  }

  private nearest(px: number): number | null {
    const x = this.x();
    let best: number | null = null;
    let distance = Infinity;
    for (const i of this.dataMonths()) {
      const d = Math.abs(x(i) - px);
      if (d < distance) {
        distance = d;
        best = i;
      }
    }
    return best;
  }
}

function lastIndex(values: readonly (number | null)[]): number | null {
  for (let i = values.length - 1; i >= 0; i--) if (values[i] !== null) return i;
  return null;
}
