import { Component, computed, input } from '@angular/core';
import { colorAttr, toneClass, type ChartColor } from './chart-color';
import { linePath } from './chart-geometry';

const WIDTH = 200;
const HEIGHT = 32;
const PAD = 5;

/**
 * Minigráfico de un año (ADR-0038): la línea en gris y el último mes con dato marcado con el
 * color de la serie. Es decorativo: la cifra y la tabla dicen lo mismo con texto.
 */
@Component({
  selector: 'app-sparkline',
  template: `
    <svg [attr.viewBox]="viewBox" aria-hidden="true" focusable="false">
      <path class="line" [attr.d]="path()" />
      @if (last(); as point) {
        <circle
          [attr.cx]="point.x"
          [attr.cy]="point.y"
          r="4"
          [attr.fill]="fill()"
          [class]="'dot ' + tone()"
        />
      }
    </svg>
  `,
  styles: `
    :host {
      display: block;
    }

    svg {
      display: block;
      width: 100%;
      height: auto;
      overflow: visible;
    }

    .line {
      fill: none;
      stroke: var(--af-chart-muted);
      stroke-width: 2;
      stroke-linejoin: round;
      stroke-linecap: round;
      vector-effect: non-scaling-stroke;
    }

    .dot {
      stroke: var(--mat-sys-surface-container-lowest);
      stroke-width: 2;
    }

    .toned {
      fill: var(--af-tone);
    }
  `,
})
export class Sparkline {
  protected readonly viewBox = `0 0 ${WIDTH} ${HEIGHT}`;

  /** Doce valores en céntimos; `null` en los meses sin dato. */
  readonly values = input.required<readonly (number | null)[]>();
  readonly color = input.required<ChartColor>();

  protected readonly fill = computed(() => colorAttr(this.color()));
  protected readonly tone = computed(() => toneClass(this.color()));

  /** Del primer al último mes con dato: el trazo ocupa todo el ancho aunque el año empiece tarde. */
  private readonly points = computed(() => {
    const all = this.values();
    const first = all.findIndex((v) => v !== null);
    if (first < 0) return [];
    const last = all.length - 1 - [...all].reverse().findIndex((v) => v !== null);
    const values = all.slice(first, last + 1);
    const known = values.filter((v): v is number => v !== null);
    const min = Math.min(0, ...known);
    const max = Math.max(...known);
    const range = max - min || 1;
    const step = (WIDTH - 2 * PAD) / Math.max(values.length - 1, 1);
    return values.map((v, i) =>
      v === null
        ? null
        : { x: PAD + i * step, y: HEIGHT - PAD - ((v - min) / range) * (HEIGHT - 2 * PAD) },
    );
  });

  protected readonly path = computed(() => linePath(this.points()));

  protected readonly last = computed(() => {
    const points = this.points();
    for (let i = points.length - 1; i >= 0; i--) {
      const point = points[i];
      if (point) return point;
    }
    return null;
  });
}
