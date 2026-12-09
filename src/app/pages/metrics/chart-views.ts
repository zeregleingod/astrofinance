import { DOCUMENT, Service, inject, signal } from '@angular/core';

/**
 * Clave de `localStorage` con el tipo de gráfico elegido en cada tarjeta de Métricas (ADR-0039):
 * solo nombres de vista, sin datos financieros.
 */
export const CHART_VIEWS_STORAGE_KEY = 'astrofinance.metricas.graficos';

export const TREND_VIEWS = ['lines', 'columns', 'balance'] as const;
export type TrendView = (typeof TREND_VIEWS)[number];

export const CATEGORY_VIEWS = ['lines', 'stacked', 'heatmap'] as const;
export type CategoryView = (typeof CATEGORY_VIEWS)[number];

export const HEAT_SCALES = ['row', 'all'] as const;
export type HeatScaleView = (typeof HEAT_SCALES)[number];

export interface ChartViewsState {
  readonly trend: TrendView;
  readonly categories: CategoryView;
  readonly heatScale: HeatScaleView;
  /** El bloque de subcategorías, con su propio tipo de gráfico y su escala. */
  readonly subcategories: CategoryView;
  readonly subHeatScale: HeatScaleView;
}

export const DEFAULT_CHART_VIEWS: ChartViewsState = {
  trend: 'lines',
  categories: 'lines',
  heatScale: 'row',
  subcategories: 'lines',
  subHeatScale: 'row',
};

/** Lo guardado, si tiene buena forma; lo que no, se queda en el valor de siempre. */
export function parseChartViews(stored: unknown): ChartViewsState {
  const record =
    typeof stored === 'object' && stored !== null ? (stored as Record<string, unknown>) : {};
  const pick = <T extends string>(options: readonly T[], value: unknown, fallback: T): T =>
    options.find((o) => o === value) ?? fallback;
  return {
    trend: pick(TREND_VIEWS, record['trend'], DEFAULT_CHART_VIEWS.trend),
    categories: pick(CATEGORY_VIEWS, record['categories'], DEFAULT_CHART_VIEWS.categories),
    heatScale: pick(HEAT_SCALES, record['heatScale'], DEFAULT_CHART_VIEWS.heatScale),
    subcategories: pick(CATEGORY_VIEWS, record['subcategories'], DEFAULT_CHART_VIEWS.subcategories),
    subHeatScale: pick(HEAT_SCALES, record['subHeatScale'], DEFAULT_CHART_VIEWS.subHeatScale),
  };
}

/**
 * El tipo de gráfico de cada tarjeta de Métricas, que se recuerda en este navegador. Si no deja
 * guardarlo, la elección vale hasta recargar.
 */
@Service()
export class ChartViews {
  private readonly storage = inject(DOCUMENT).defaultView?.localStorage;
  private readonly state = signal(this.read());

  readonly views = this.state.asReadonly();

  set(change: Partial<ChartViewsState>): void {
    const next = parseChartViews({ ...this.state(), ...change });
    this.state.set(next);
    try {
      this.storage?.setItem(CHART_VIEWS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Almacenamiento bloqueado: la elección vale solo para esta sesión.
    }
  }

  private read(): ChartViewsState {
    try {
      const stored = this.storage?.getItem(CHART_VIEWS_STORAGE_KEY);
      return parseChartViews(stored ? JSON.parse(stored) : null);
    } catch {
      return DEFAULT_CHART_VIEWS;
    }
  }
}
