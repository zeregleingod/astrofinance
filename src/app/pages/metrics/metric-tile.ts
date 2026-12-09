import { Component, computed, input } from '@angular/core';
import type { MetricSeries } from '@domain/reports/year-metrics';
import { formatShare } from '@ui/charts/number-locale';
import { Sparkline } from '@ui/charts/sparkline';
import { Swatch } from '@ui/charts/swatch';
import type { ChartColor } from '@ui/charts/chart-color';
import { CentsPipe } from '@ui/format/cents-pipe';
import { TEXTS } from '@ui/texts';

/**
 * Tarjeta de una métrica (ADR-0038): el importe del mes, la diferencia con el anterior (flecha,
 * palabra para lectores de pantalla y color según sea bueno o malo) y el minigráfico del año.
 * Solo lleva contenido de frase (`span`), para poder ir dentro de un botón.
 */
@Component({
  selector: 'app-metric-tile',
  imports: [CentsPipe, Sparkline, Swatch],
  template: `
    <span class="label">
      @if (color(); as color) {
        <app-swatch [color]="color" />
      }
      <span class="name" [attr.title]="label()">{{ label() }}</span>
    </span>
    <span class="value">{{ metric().current ?? 0 | cents }}</span>
    <span
      class="delta"
      [class.good]="delta()?.tone === 'good'"
      [class.bad]="delta()?.tone === 'bad'"
    >
      @if (delta(); as delta) {
        <strong
          ><span aria-hidden="true">{{ delta.arrow }}</span
          ><span class="visually-hidden">{{ delta.word }}</span> {{ delta.amount | cents }}</strong
        >
        {{ texts.metrics.versus }} {{ previousMonth() }}
      } @else {
        {{ texts.metrics.noPrevious }}
      }
      @if (share(); as share) {
        · {{ share }} {{ texts.metrics.shareOfExpense }}
      }
    </span>
    <app-sparkline [values]="metric().months" [color]="sparkColor()" />
  `,
  styleUrl: './metric-tile.scss',
})
export class MetricTile {
  protected readonly texts = TEXTS;

  readonly label = input.required<string>();
  readonly metric = input.required<MetricSeries & { readonly share?: number | null }>();
  /** Color de la categoría, para el punto junto al nombre. */
  readonly color = input<ChartColor | null>(null);
  /** Color del último punto del minigráfico. */
  readonly sparkColor = input.required<ChartColor>();
  /** Si subir es bueno (ingresos, ahorro, balance) o malo (gastos). */
  readonly upIsGood = input(true);
  /** El nombre del mes anterior, para «frente a octubre». */
  readonly previousMonth = input<string | null>(null);

  protected readonly delta = computed(() => {
    const { current, previous } = this.metric();
    if (current === null || previous === null || this.previousMonth() === null) return null;
    const diff = current - previous;
    const t = this.texts.metrics;
    if (diff === 0) return { arrow: '=', word: t.same, amount: 0, tone: 'neutral' as const };
    const up = diff > 0;
    return {
      arrow: up ? '▲' : '▼',
      word: up ? t.up : t.down,
      amount: Math.abs(diff),
      tone: up === this.upIsGood() ? ('good' as const) : ('bad' as const),
    };
  });

  protected readonly share = computed(() => {
    const share = this.metric().share;
    return share === undefined || share === null ? null : formatShare(share);
  });
}
