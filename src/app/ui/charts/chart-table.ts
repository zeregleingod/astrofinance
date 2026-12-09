import { Component, input } from '@angular/core';
import { CentsPipe } from '@ui/format/cents-pipe';
import { TEXTS } from '@ui/texts';

/** Una fila de la tabla: doce importes en céntimos (`null` sin dato) y su total. */
export interface ChartTableRow {
  readonly key: string;
  readonly name: string;
  readonly values: readonly (number | null)[];
  readonly total: number;
}

/**
 * Los datos de un gráfico como tabla, plegada bajo «Ver como tabla» (ADR-0038): la misma
 * información sin depender del color ni del ratón.
 */
@Component({
  selector: 'app-chart-table',
  imports: [CentsPipe],
  template: `
    <details>
      <summary>{{ texts.charts.showTable }}</summary>
      <div class="scroll" role="region" tabindex="0" [attr.aria-label]="caption()">
        <table>
          <caption class="visually-hidden">
            {{
              caption()
            }}
          </caption>
          <thead>
            <tr>
              <td></td>
              @for (month of months(); track $index) {
                <th scope="col">{{ month }}</th>
              }
              <th scope="col">{{ texts.charts.total }}</th>
            </tr>
          </thead>
          <tbody>
            @for (row of rows(); track row.key) {
              <tr>
                <th scope="row">{{ row.name }}</th>
                @for (value of row.values; track $index) {
                  <td>
                    @if (value === null) {
                      <span aria-hidden="true">—</span>
                      <span class="visually-hidden">{{ texts.charts.noData }}</span>
                    } @else {
                      {{ value | cents: false }}
                    }
                  </td>
                }
                <td class="total">{{ row.total | cents: false }}</td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    </details>
  `,
  styles: `
    :host {
      position: relative;
      display: block;
      margin-top: 8px;
      font: var(--mat-sys-body-small);
    }

    summary {
      width: fit-content;
      cursor: pointer;
      color: var(--mat-sys-primary);
      font-weight: 500;
      border-radius: 4px;
    }

    summary:focus-visible,
    .scroll:focus-visible {
      outline: 2px solid var(--mat-sys-primary);
      outline-offset: 2px;
    }

    .scroll {
      margin-top: 8px;
      overflow-x: auto;
    }

    table {
      width: 100%;
      border-collapse: collapse;
      font-variant-numeric: tabular-nums;
    }

    th,
    td {
      padding: 4px 8px;
      text-align: right;
      white-space: nowrap;
      border-bottom: 1px solid var(--af-chart-grid);
    }

    thead th {
      font-weight: 500;
      color: var(--mat-sys-on-surface-variant);
    }

    tbody th {
      text-align: left;
      font-weight: 500;
    }

    .total {
      font-weight: 500;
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
export class ChartTable {
  protected readonly texts = TEXTS;

  /** Qué datos son, para los lectores de pantalla. */
  readonly caption = input.required<string>();
  /** Los doce meses, abreviados. */
  readonly months = input.required<readonly string[]>();
  readonly rows = input.required<readonly ChartTableRow[]>();
}
