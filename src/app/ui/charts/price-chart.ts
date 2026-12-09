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
import type { FixedPaymentCharge } from '@domain/recurring/fixed-payments';
import { TEXTS } from '@ui/texts';
import { stepPath } from './chart-geometry';
import { ChartTooltipBox, type ChartTooltip } from './chart-tooltip';
import { injectChartWidth } from './chart-width';

const MINI = { width: 150, height: 36, left: 4, right: 6, top: 6, bottom: 6 };
const FULL = { height: 170, left: 64, right: 16, top: 22, bottom: 24 };
/** Puntos del minigráfico: los cobros del último año. */
const MINI_POINTS = 12;

interface Point {
  readonly key: string;
  readonly x: number;
  readonly y: number;
  readonly charge: FixedPaymentCharge;
  /** Sube (`up`) o baja (`down`) respecto al cobro anterior; `null` si no cambia. */
  readonly change: 'up' | 'down' | null;
  /** Lo que cambia respecto al anterior, en positivo. */
  readonly delta: number;
}

/**
 * El precio de un pago fijo en escalones (ADR-0040): se mantiene de un cobro a otro y sube (en
 * rojo) o baja (en verde) donde cambia. En pequeño, los cobros del último año sin ejes, marcando
 * solo el último y los cambios desde `recentSince`. En grande, todos los cobros, con la cifra de
 * cada cambio y un recuadro al pasar el ratón. Es solo dibujo: la tabla de cobros dice lo mismo.
 */
@Component({
  selector: 'app-price-chart',
  imports: [ChartTooltipBox],
  template: `
    <svg
      [attr.viewBox]="'0 0 ' + width() + ' ' + height()"
      [attr.width]="mini() ? null : width()"
      [attr.height]="mini() ? null : height()"
      aria-hidden="true"
      focusable="false"
      (pointermove)="onPointerMove($event)"
      (pointerleave)="active.set(null)"
    >
      @if (!mini()) {
        @for (tick of ticks(); track tick.value) {
          <line
            class="grid"
            [attr.x1]="left"
            [attr.x2]="width() - right"
            [attr.y1]="tick.y"
            [attr.y2]="tick.y"
          />
          <text class="tick" text-anchor="end" [attr.x]="left - 8" [attr.y]="tick.y + 4">
            {{ tick.label }}
          </text>
        }
        @for (label of xLabels(); track label.key) {
          <text
            class="tick"
            [attr.text-anchor]="label.anchor"
            [attr.x]="label.anchor === 'end' ? label.x + 4 : label.x"
            [attr.y]="height() - 4"
          >
            {{ label.text }}
          </text>
        }
      }
      <path class="line" [class.muted]="mini()" [attr.d]="path()" />
      @for (point of dots(); track point.key) {
        <circle
          [attr.cx]="point.x"
          [attr.cy]="point.y"
          [attr.r]="point.change && !mini() ? 5 : 3.5"
          [class]="'dot ' + (point.change ?? 'same')"
        />
        @if (!mini() && point.change) {
          <text class="value" text-anchor="middle" [attr.x]="point.x" [attr.y]="point.y - 10">
            {{ point.change === 'up' ? '▲' : '▼' }} {{ cents(point.charge.cents) }}
          </text>
        }
      }
    </svg>
    @if (tip(); as tip) {
      <app-chart-tooltip #tooltipBox [tip]="tip" [class.left]="tipOnLeft()" />
    }
  `,
  styles: `
    :host {
      position: relative;
      display: block;
      min-width: 0;
    }

    svg {
      display: block;
      overflow: visible;
    }

    :host(.mini) svg {
      width: 100%;
      height: auto;
    }

    text {
      font-family: inherit;
      fill: var(--mat-sys-on-surface-variant);
    }

    .tick {
      font-size: 11px;
      font-variant-numeric: tabular-nums;
    }

    .value {
      font-size: 12px;
      font-weight: 500;
      font-variant-numeric: tabular-nums;
      fill: var(--mat-sys-on-surface);
    }

    .grid {
      stroke: var(--af-chart-grid);
    }

    .line {
      fill: none;
      stroke: var(--mat-sys-primary);
      stroke-width: 2;
      stroke-linejoin: round;

      &.muted {
        stroke: var(--af-chart-muted);
        vector-effect: non-scaling-stroke;
      }
    }

    .dot {
      stroke: var(--mat-sys-surface-container-lowest);
      stroke-width: 2;

      &.same {
        fill: var(--mat-sys-primary);
      }

      &.up {
        fill: var(--af-chart-negative);
      }

      &.down {
        fill: var(--af-positive);
      }
    }
  `,
  host: { '[class.mini]': 'mini()' },
})
export class PriceChart {
  protected readonly left = FULL.left;
  protected readonly right = FULL.right;
  protected readonly cents = (value: number) => formatCents(value);

  /** Los cobros, del más antiguo al más reciente. */
  readonly charges = input.required<readonly FixedPaymentCharge[]>();
  readonly mini = input(false);
  /** En pequeño, los cambios anteriores a esta fecha no se marcan. */
  readonly recentSince = input('');

  private readonly measured = injectChartWidth(560);
  private readonly tooltipBox = viewChild('tooltipBox', { read: ElementRef<HTMLElement> });
  protected readonly active = signal<number | null>(null);

  protected readonly width = computed(() => (this.mini() ? MINI.width : this.measured()));
  protected readonly height = computed(() => (this.mini() ? MINI.height : FULL.height));

  constructor() {
    afterRenderEffect(() => {
      const box = this.tooltipBox()?.nativeElement;
      const point = this.activePoint();
      if (box && point) {
        box.style.left = `${point.x}px`;
        box.style.top = `${Math.max(point.y - 60, 0)}px`;
      }
    });
  }

  private readonly shown = computed(() =>
    this.mini() ? this.charges().slice(-MINI_POINTS) : this.charges(),
  );

  private readonly range = computed(() => {
    const values = this.shown().map((c) => c.cents);
    const lo = values.length ? Math.min(...values) : 0;
    const hi = values.length ? Math.max(...values) : 0;
    const span = hi - lo || hi * 0.2 || 1;
    const pad = this.mini() ? 0.5 : 0.6;
    return { lo, hi, min: lo - span * pad, max: hi + span * pad };
  });

  protected readonly points = computed((): Point[] => {
    const charges = this.shown();
    const box = this.mini() ? MINI : { ...FULL, width: this.width() };
    const { min, max } = this.range();
    const inner = this.width() - box.left - box.right;
    const step = charges.length > 1 ? inner / (charges.length - 1) : 0;
    return charges.map((charge, i) => {
      const before = charges[i - 1];
      const delta = before ? charge.cents - before.cents : 0;
      return {
        key: `${charge.date}-${i}`,
        x: box.left + (charges.length > 1 ? i * step : inner / 2),
        y: box.top + ((this.height() - box.top - box.bottom) * (max - charge.cents)) / (max - min),
        charge,
        change: delta > 0 ? 'up' : delta < 0 ? 'down' : null,
        delta: Math.abs(delta),
      };
    });
  });

  protected readonly path = computed(() => stepPath(this.points()));

  /** En pequeño, el último cobro y los cambios recientes; en grande, todos los cobros. */
  protected readonly dots = computed(() => {
    const points = this.points();
    if (!this.mini()) return points;
    const since = this.recentSince();
    return points
      .map((p, i) => ({ ...p, change: p.change && p.charge.date >= since ? p.change : null, i }))
      .filter((p) => p.change !== null || p.i === points.length - 1);
  });

  protected readonly ticks = computed(() => {
    const { lo, hi } = this.range();
    const y = (v: number) => {
      const { min, max } = this.range();
      return FULL.top + ((FULL.height - FULL.top - FULL.bottom) * (max - v)) / (max - min);
    };
    return [...new Set([lo, hi])].map((value) => ({
      value,
      y: y(value),
      label: formatCents(value),
    }));
  });

  /** Tantos meses como quepan (unos 72 px cada uno), siempre con el último. */
  protected readonly xLabels = computed(() => {
    const points = this.points();
    const room = Math.max(Math.floor((this.width() - FULL.left - FULL.right) / 72), 2);
    const every = Math.max(Math.ceil(points.length / room), 1);
    const last = points.length - 1;
    return points
      .filter((_, i) => (i % every === 0 && last - i >= every) || i === last)
      .map((p, k, shown) => ({
        key: p.key,
        x: p.x,
        text: shortMonth(p.charge.date),
        anchor: k === shown.length - 1 && shown.length > 1 ? 'end' : 'middle',
      }));
  });

  protected readonly activePoint = computed(() => {
    const i = this.active();
    return i === null ? null : (this.points()[i] ?? null);
  });

  protected readonly tip = computed((): ChartTooltip | null => {
    const point = this.activePoint();
    if (!point) return null;
    const t = TEXTS.fixedPayments;
    const rows = [{ label: t.charge, value: formatCents(point.charge.cents) }];
    if (point.change) {
      rows.push({
        label: point.change === 'up' ? `▲ ${t.rose}` : `▼ ${t.fell}`,
        value: formatCents(point.delta),
      });
    }
    return { title: dayMonthYear(point.charge.date), rows };
  });

  protected readonly tipOnLeft = computed(() => (this.activePoint()?.x ?? 0) > this.width() / 2);

  protected onPointerMove(event: PointerEvent): void {
    if (this.mini()) return;
    const target = event.currentTarget as Element | null;
    const points = this.points();
    if (!target || points.length === 0) return;
    const x = event.clientX - target.getBoundingClientRect().left;
    let best = 0;
    points.forEach((p, i) => {
      if (Math.abs(p.x - x) < Math.abs((points[best]?.x ?? 0) - x)) best = i;
    });
    this.active.set(best);
  }
}

/** «sep 2026». */
export function shortMonth(date: string): string {
  return `${TEXTS.period.monthsShort[Number(date.slice(5, 7)) - 1] ?? ''} ${date.slice(0, 4)}`;
}

/** «15 sep 2026». */
export function dayMonthYear(date: string): string {
  return `${Number(date.slice(8, 10))} ${shortMonth(date)}`;
}
