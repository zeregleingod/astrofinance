import { Component, computed, input } from '@angular/core';
import { colorAttr, toneClass, type ChartColor } from './chart-color';

/**
 * La muestra de color de una serie junto a su nombre (leyendas, tarjetas, recuadros): un
 * cuadrado o un trazo de línea. Decorativa: el nombre va siempre al lado.
 */
@Component({
  selector: 'app-swatch',
  template: `
    <svg [attr.viewBox]="viewBox()" aria-hidden="true" focusable="false">
      <rect
        [attr.width]="size().w"
        [attr.height]="size().h"
        [attr.rx]="size().r"
        [attr.fill]="fill()"
        [class]="tone()"
      />
    </svg>
  `,
  styles: `
    :host {
      display: inline-flex;
      flex: none;
    }

    svg {
      display: block;
      width: auto;
      height: 10px;
    }

    :host(.line) svg {
      height: 3px;
    }

    :host(.thin) svg {
      height: 1px;
    }

    .toned {
      fill: var(--af-tone);
    }
  `,
  host: { '[class.line]': "shape() === 'line'", '[class.thin]': "shape() === 'thin'" },
})
export class Swatch {
  readonly color = input.required<ChartColor>();
  /** Cuadrado (barras, tarjetas), trazo de línea o trazo fino (referencia). */
  readonly shape = input<'square' | 'line' | 'thin'>('square');

  protected readonly size = computed(() => {
    switch (this.shape()) {
      case 'line':
        return { w: 14, h: 3, r: 1.5 };
      case 'thin':
        return { w: 14, h: 1, r: 0 };
      default:
        return { w: 10, h: 10, r: 3 };
    }
  });

  protected readonly viewBox = computed(() => `0 0 ${this.size().w} ${this.size().h}`);
  protected readonly fill = computed(() => colorAttr(this.color()));
  protected readonly tone = computed(() => toneClass(this.color()));
}
