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
import { colorAttr, toneClass } from './chart-color';
import { ChartTooltipBox, tooltipSentence, type ChartTooltip } from './chart-tooltip';
import { injectChartWidth } from './chart-width';
import type { ChartSeries } from './line-chart';

/** Con qué se compara cada cuadro: con su propia fila o con todo el mapa. */
export type HeatScale = 'row' | 'all';

const HEADER = 24;
const ROW = 38;
/** Por debajo de este ancho, sin columna de totales y con los nombres más cortos. */
const WIDE = 560;
/** Lo menos que se tiñe un cuadro con dato, para que no se confunda con uno vacío. */
const MIN_OPACITY = 0.1;

let nextId = 0;

interface Cell {
  readonly key: string;
  /** La serie (fila) a la que pertenece, para apagarla si hay otra resaltada. */
  readonly series: string;
  readonly row: number;
  readonly month: number;
  readonly x: number;
  readonly y: number;
  readonly opacity: number | null;
}

/**
 * Mapa de calor del año (ADR-0039): una fila por serie y un cuadro por mes, en un único tono que
 * se oscurece cuanto mayor es el importe. Los meses sin dato van rayados. Se recorre con las
 * flechas (izquierda y derecha, meses; arriba y abajo, filas) y cada cuadro se anuncia.
 */
@Component({
  selector: 'app-heat-map',
  imports: [ChartTooltipBox],
  template: `
    <div
      class="frame"
      role="group"
      tabindex="0"
      [attr.aria-label]="label()"
      [attr.aria-describedby]="hintId"
      (focus)="onFocus()"
      (blur)="active.set(null)"
      (keydown)="onKeydown($event)"
    >
      <svg
        [attr.viewBox]="'0 0 ' + width() + ' ' + height()"
        [attr.width]="width()"
        [attr.height]="height()"
        aria-hidden="true"
        focusable="false"
        (pointermove)="onPointerMove($event)"
        (pointerleave)="active.set(null)"
      >
        <defs>
          <pattern
            [attr.id]="patternId"
            width="6"
            height="6"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(135)"
          >
            <line class="hatch" x1="0" y1="0" x2="0" y2="6" />
          </pattern>
        </defs>
        @for (month of xLabels(); track $index) {
          <text class="tick" text-anchor="middle" [attr.x]="month.x" y="16">{{ month.label }}</text>
        }
        @if (layout().total) {
          <text class="tick" text-anchor="end" [attr.x]="width()" y="16">
            {{ texts.charts.total }}
          </text>
        }
        @for (row of rows(); track row.key) {
          <rect
            [attr.x]="0"
            [attr.y]="row.y + ROW / 2 - 5"
            width="10"
            height="10"
            rx="3"
            [attr.fill]="colorAttr(row.color)"
            [class]="toneClass(row.color)"
            [class.dimmed]="dimmed(row.key)"
          />
          <text
            class="name"
            [class.dimmed]="dimmed(row.key)"
            [attr.x]="16"
            [attr.y]="row.y + ROW / 2 + 4"
          >
            {{ row.name }}
          </text>
          @if (layout().total) {
            <text class="total" text-anchor="end" [attr.x]="width()" [attr.y]="row.y + ROW / 2 + 4">
              {{ row.total }}
            </text>
          }
        }
        @for (cell of cells(); track cell.key) {
          @if (cell.opacity === null) {
            <rect
              class="empty"
              [attr.x]="cell.x"
              [attr.y]="cell.y"
              [attr.width]="layout().cell"
              [attr.height]="ROW - 2"
              rx="6"
              [attr.fill]="'url(#' + patternId + ')'"
              [class.dimmed]="dimmed(cell.series)"
            />
          } @else {
            <rect
              class="cell"
              [attr.x]="cell.x"
              [attr.y]="cell.y"
              [attr.width]="layout().cell"
              [attr.height]="ROW - 2"
              rx="6"
              [attr.fill-opacity]="cell.opacity"
              [class.dimmed]="dimmed(cell.series)"
            />
          }
        }
        @if (activeCell(); as cell) {
          <rect
            class="focus-ring"
            [attr.x]="cell.x - 1"
            [attr.y]="cell.y - 1"
            [attr.width]="layout().cell + 2"
            [attr.height]="ROW"
            rx="7"
          />
        }
      </svg>

      @if (tip(); as tip) {
        <app-chart-tooltip #tooltipBox [tip]="tip" [class.left]="tipOnLeft()" />
      }
    </div>
    <p class="visually-hidden" [id]="hintId">{{ texts.charts.gridHint }}</p>
    <p class="visually-hidden" aria-live="polite">{{ announcement() }}</p>
  `,
  styles: `
    :host {
      position: relative;
      display: block;
      min-width: 0;
    }

    .frame {
      position: relative;
      border-radius: 8px;

      &:focus-visible {
        outline: 2px solid var(--mat-sys-primary);
        outline-offset: 4px;
      }
    }

    svg {
      display: block;
      overflow: visible;
      touch-action: pan-y;
    }

    text {
      font-family: inherit;
      fill: var(--mat-sys-on-surface-variant);
    }

    .tick {
      font-size: 11px;
    }

    .name {
      font-size: 13px;
      fill: var(--mat-sys-on-surface);
    }

    .total {
      font-size: 13px;
      font-weight: 500;
      font-variant-numeric: tabular-nums;
      fill: var(--mat-sys-on-surface);
    }

    .toned {
      fill: var(--af-tone);
    }

    .cell {
      fill: var(--af-chart-heat);
    }

    /* Otra fila resaltada (al pasar por la leyenda): esta pasa a segundo plano. */
    rect.dimmed:not(.empty) {
      fill: var(--af-chart-dimmed);
    }

    .empty.dimmed,
    .name.dimmed {
      opacity: 0.4;
    }

    @media (prefers-reduced-motion: no-preference) {
      rect,
      .name {
        transition:
          fill 150ms ease-out,
          opacity 150ms ease-out;
      }
    }

    .hatch {
      stroke: var(--af-chart-axis);
      stroke-width: 1;
    }

    .focus-ring {
      fill: none;
      stroke: var(--mat-sys-on-surface);
      stroke-width: 2;
    }

    .visually-hidden {
      position: absolute;
      width: 1px;
      height: 1px;
      margin: -1px;
      padding: 0;
      overflow: hidden;
      clip: rect(0 0 0 0);
      white-space: nowrap;
      border: 0;
    }
  `,
})
export class HeatMap {
  protected readonly texts = TEXTS;
  protected readonly colorAttr = colorAttr;
  protected readonly toneClass = toneClass;
  protected readonly ROW = ROW;
  protected readonly hintId = `heat-map-hint-${nextId}`;
  protected readonly patternId = `heat-map-empty-${nextId++}`;

  readonly series = input.required<readonly ChartSeries[]>();
  /** Los doce meses, abreviados. */
  readonly months = input.required<readonly string[]>();
  /** Nombre accesible del mapa. */
  readonly label = input.required<string>();
  readonly scale = input<HeatScale>('row');
  /** El contenido del recuadro de un cuadro: la fila (índice en `series`) y el mes (0–11). */
  readonly tooltip = input.required<(row: number, month: number) => ChartTooltip>();
  /**
   * La fila resaltada (su `key`): las demás pierden el color hasta que vuelve a `null`. Lo marca
   * la página al pasar por la leyenda o por una tarjeta de categoría.
   */
  readonly highlight = input<string | null>(null);

  /** Si la fila queda apagada porque hay otra resaltada. */
  protected dimmed(key: string): boolean {
    const highlight = this.highlight();
    return highlight !== null && highlight !== key;
  }

  protected readonly width = injectChartWidth();
  private readonly tooltipBox = viewChild('tooltipBox', { read: ElementRef<HTMLElement> });
  protected readonly active = signal<{ row: number; month: number } | null>(null);

  constructor() {
    afterRenderEffect(() => {
      const box = this.tooltipBox()?.nativeElement;
      const cell = this.activeCell();
      if (!box || !cell) return;
      box.style.left = `${cell.x + this.layout().cell / 2}px`;
      box.style.top = `${cell.y + ROW}px`;
    });
  }

  protected readonly layout = computed(() => {
    const wide = this.width() >= WIDE;
    const name = wide ? 180 : 112;
    const total = wide ? 100 : 0;
    const cell = Math.max((this.width() - name - total) / 12 - 2, 4);
    return { name, total: total > 0, cell, totalWidth: total };
  });

  protected readonly height = computed(() => HEADER + this.series().length * ROW);

  private readonly cellX = computed(() => {
    const { name, cell } = this.layout();
    return (month: number) => name + month * (cell + 2);
  });

  protected readonly xLabels = computed(() => {
    const x = this.cellX();
    const half = this.layout().cell / 2;
    return this.months().map((label, i) => ({ label, x: x(i) + half }));
  });

  protected readonly rows = computed(() => {
    // Los nombres largos se recortan para no pisar los cuadros (el nombre entero está en la tabla
    // y en el recuadro).
    const max = Math.floor((this.layout().name - 24) / 7);
    return this.series().map((s, k) => ({
      key: s.key,
      color: s.color,
      name: s.name.length > max ? `${s.name.slice(0, Math.max(max - 1, 1))}…` : s.name,
      total: formatCents(s.values.reduce<number>((acc, v) => acc + (v ?? 0), 0)),
      y: HEADER + k * ROW,
    }));
  });

  protected readonly cells = computed((): Cell[] => {
    const series = this.series();
    const all = series.flatMap((s) => s.values.filter((v): v is number => v !== null));
    const x = this.cellX();
    return series.flatMap((s, row) => {
      // Desde cero hasta lo más alto de la fila (o de todo el mapa): una cuota fija se ve pareja
      // y no se exageran diferencias de céntimos.
      const values = this.scale() === 'row' ? s.values.filter((v): v is number => v !== null) : all;
      const max = values.length ? Math.max(...values) : 0;
      return s.values.map((v, month) => ({
        key: `${s.key}-${month}`,
        series: s.key,
        row,
        month,
        x: x(month),
        y: HEADER + row * ROW + 1,
        opacity:
          v === null
            ? null
            : max <= 0
              ? MIN_OPACITY
              : Math.round((MIN_OPACITY + (1 - MIN_OPACITY) * Math.max(0, v / max)) * 1000) / 1000,
      }));
    });
  });

  protected readonly activeCell = computed(() => {
    const active = this.active();
    if (!active) return null;
    return this.cells().find((c) => c.row === active.row && c.month === active.month) ?? null;
  });

  protected readonly tip = computed(() => {
    const active = this.active();
    return active ? this.tooltip()(active.row, active.month) : null;
  });

  protected readonly tipOnLeft = computed(() => {
    const cell = this.activeCell();
    return cell ? cell.x > this.width() / 2 : false;
  });

  protected readonly announcement = computed(() => tooltipSentence(this.tip()));

  protected onFocus(): void {
    if (this.active() !== null || this.series().length === 0) return;
    // El último mes con dato de cualquier fila.
    let last = 0;
    for (const s of this.series())
      s.values.forEach((v, i) => {
        if (v !== null) last = Math.max(last, i);
      });
    this.active.set({ row: 0, month: last });
  }

  protected onKeydown(event: KeyboardEvent): void {
    const active = this.active();
    const rows = this.series().length;
    if (!active || rows === 0) return;
    let { row, month } = active;
    switch (event.key) {
      case 'ArrowRight':
        month = Math.min(month + 1, 11);
        break;
      case 'ArrowLeft':
        month = Math.max(month - 1, 0);
        break;
      case 'ArrowDown':
        row = Math.min(row + 1, rows - 1);
        break;
      case 'ArrowUp':
        row = Math.max(row - 1, 0);
        break;
      case 'Home':
        month = 0;
        break;
      case 'End':
        month = 11;
        break;
      case 'Escape':
        this.active.set(null);
        return;
      default:
        return;
    }
    event.preventDefault();
    this.active.set({ row, month });
  }

  protected onPointerMove(event: PointerEvent): void {
    const target = event.currentTarget as Element | null;
    if (!target) return;
    const box = target.getBoundingClientRect();
    const px = event.clientX - box.left;
    const py = event.clientY - box.top;
    const { name, cell } = this.layout();
    const month = Math.floor((px - name) / (cell + 2));
    const row = Math.floor((py - HEADER) / ROW);
    const inside = px >= name && month >= 0 && month < 12 && row >= 0 && row < this.series().length;
    this.active.set(inside ? { row, month } : null);
  }
}
