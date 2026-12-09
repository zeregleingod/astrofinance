import { Component, input } from '@angular/core';
import type { ChartColor } from './chart-color';
import { Swatch } from './swatch';

export interface TooltipRow {
  readonly label: string;
  readonly value: string;
  readonly color?: ChartColor;
}

/** Lo que dice el recuadro de un mes: título, filas y, tras una raya, el pie. */
export interface ChartTooltip {
  readonly title: string;
  readonly rows: readonly TooltipRow[];
  readonly footer?: readonly TooltipRow[];
}

/** El recuadro en una frase, para la región viva de los lectores de pantalla. */
export function tooltipSentence(tip: ChartTooltip | null): string {
  if (!tip) return '';
  const rows = [...tip.rows, ...(tip.footer ?? [])].map((r) => `${r.label}: ${r.value}`);
  return `${tip.title}. ${rows.join('. ')}`;
}

/**
 * El recuadro con el detalle de un mes que sale sobre los gráficos (ADR-0038). Lo coloca el
 * gráfico (`left`); con la clase `left` se abre hacia la izquierda del punto. Es solo visual: lo
 * mismo se anuncia aparte en una región viva.
 */
@Component({
  selector: 'app-chart-tooltip',
  imports: [Swatch],
  template: `
    <p class="title">{{ tip().title }}</p>
    @for (row of tip().rows; track $index) {
      <p class="row">
        <span class="label">
          @if (row.color) {
            <app-swatch [color]="row.color" />
          }
          {{ row.label }}
        </span>
        <span class="value">{{ row.value }}</span>
      </p>
    }
    @if (tip().footer?.length) {
      <hr />
      @for (row of tip().footer; track $index) {
        <p class="row">
          <span class="label">{{ row.label }}</span>
          <span class="value">{{ row.value }}</span>
        </p>
      }
    }
  `,
  styles: `
    :host {
      position: absolute;
      top: 0;
      z-index: 1;
      min-width: 180px;
      padding: 8px 12px;
      border: 1px solid var(--af-chart-grid);
      border-radius: 10px;
      background: var(--mat-sys-surface-container-lowest);
      box-shadow: 0 4px 20px rgb(0 0 0 / 0.16);
      font: var(--mat-sys-body-small);
      pointer-events: none;
      transform: translateX(14px);
    }

    :host(.left) {
      transform: translateX(calc(-100% - 14px));
    }

    p {
      margin: 0;
    }

    hr {
      margin: 4px 0;
      border: 0;
      border-top: 1px solid var(--af-chart-grid);
    }

    .title {
      margin-bottom: 4px;
      font-weight: 600;
    }

    .row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 16px;
    }

    .label {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      color: var(--mat-sys-on-surface-variant);
    }

    .value {
      font-weight: 500;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
  `,
  host: { 'aria-hidden': 'true' },
})
export class ChartTooltipBox {
  readonly tip = input.required<ChartTooltip>();
}
