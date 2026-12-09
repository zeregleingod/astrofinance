/**
 * Colores de los gráficos sin estilos en línea (la plantilla no los permite): un hexadecimal de
 * categoría va como atributo SVG; un tono del tema, que cambia con el modo oscuro, como clase
 * (`af-tone-*` en `styles.scss`, que fija `--af-tone`).
 */
export const CHART_TONES = [
  'income',
  'expense',
  'primary',
  'outline',
  'negative',
  'series-1',
  'series-2',
  'series-3',
  'series-4',
  'series-5',
  'series-6',
  'other',
] as const;

/** La paleta categórica en su orden fijo (ADR-0040): la serie n lleva el color n. */
export const SERIES_TONES = [
  'series-1',
  'series-2',
  'series-3',
  'series-4',
  'series-5',
  'series-6',
] as const;

export type ChartTone = (typeof CHART_TONES)[number];

/** Un `#rrggbb` de categoría o un tono del tema. */
export type ChartColor = string;

export function isTone(color: ChartColor): color is ChartTone {
  return (CHART_TONES as readonly string[]).includes(color);
}

/** El color como atributo `fill`/`stroke`; `null` si es un tono (lo pone la clase). */
export function colorAttr(color: ChartColor): string | null {
  return isTone(color) ? null : color;
}

/** Las clases de un tono del tema; vacío si es un hexadecimal. */
export function toneClass(color: ChartColor): string {
  return isTone(color) ? `toned af-tone-${color}` : '';
}
