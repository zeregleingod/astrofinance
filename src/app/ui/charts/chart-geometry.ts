/** Escala del eje vertical: límites redondos y las marcas entre ellos (en céntimos). */
export interface NiceScale {
  readonly min: number;
  readonly max: number;
  readonly ticks: readonly number[];
}

/** El paso más pequeño de la escala: 1 €. */
const MIN_STEP = 100;

/**
 * Escala de `min` a `max` con unas `count` marcas en números redondos (1, 2, 2,5 o 5 por una
 * potencia de diez). El cero siempre entra: las magnitudes se leen desde la base.
 */
export function niceScale(min: number, max: number, count = 5): NiceScale {
  const low = Math.min(0, min);
  const high = Math.max(0, max);
  const raw = Math.max((high - low) / count, MIN_STEP);
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((f) => f * magnitude).find((s) => s >= raw) ?? raw;
  const lo = Math.floor(low / step) * step;
  const hi = Math.max(Math.ceil(high / step) * step, lo + step);
  const ticks: number[] = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.round(v));
  return { min: lo, max: hi, ticks };
}

/**
 * Coloca etiquetas en vertical lo más cerca posible de donde quieren ir (`wanted`), separadas al
 * menos `gap` y dentro de `[top, bottom]`. Devuelve las posiciones en el mismo orden.
 */
export function spreadLabels(
  wanted: readonly number[],
  gap: number,
  top: number,
  bottom: number,
): number[] {
  const order = wanted.map((y, i) => ({ y, i })).sort((a, b) => a.y - b.y);
  const placed = order.map((o) => o.y);
  for (let k = 1; k < placed.length; k++) {
    placed[k] = Math.max(placed[k] ?? 0, (placed[k - 1] ?? 0) + gap);
  }
  const overflow = (placed.at(-1) ?? bottom) - bottom;
  if (overflow > 0) for (let k = 0; k < placed.length; k++) placed[k] = (placed[k] ?? 0) - overflow;
  for (let k = placed.length - 2; k >= 0; k--) {
    placed[k] = Math.min(placed[k] ?? 0, (placed[k + 1] ?? 0) - gap);
  }
  const underflow = top - (placed[0] ?? top);
  if (underflow > 0)
    for (let k = 0; k < placed.length; k++) placed[k] = (placed[k] ?? 0) + underflow;
  const result: number[] = Array.from({ length: wanted.length }, () => 0);
  order.forEach((o, k) => (result[o.i] = placed[k] ?? o.y));
  return result;
}

/** Trazo SVG de una línea que se corta donde falta el dato (`null`). */
export function linePath(points: readonly ({ x: number; y: number } | null)[]): string {
  let d = '';
  let open = false;
  for (const p of points) {
    if (p === null) {
      open = false;
      continue;
    }
    d += `${open ? 'L' : 'M'}${round(p.x)},${round(p.y)}`;
    open = true;
  }
  return d;
}

/**
 * Trazo en escalones (ADR-0040): el valor se mantiene hasta el punto siguiente y ahí sube o baja
 * en vertical, como un precio que cambia de un cobro a otro. Un punto suelto es un trazo corto.
 */
export function stepPath(points: readonly { x: number; y: number }[]): string {
  const [first, ...rest] = points;
  if (!first) return '';
  let d = `M${round(first.x)},${round(first.y)}`;
  for (const p of rest) d += `H${round(p.x)}V${round(p.y)}`;
  return rest.length ? d : `${d}H${round(first.x + 1)}`;
}

/**
 * Relleno bajo cada tramo de la línea hasta `baseY`, también cortado donde falta el dato. Un
 * punto suelto no tiene área.
 */
export function areaPath(
  points: readonly ({ x: number; y: number } | null)[],
  baseY: number,
): string {
  const runs: { x: number; y: number }[][] = [[]];
  for (const p of points) {
    if (p === null) runs.push([]);
    else runs.at(-1)?.push(p);
  }
  return runs
    .filter((run) => run.length > 1)
    .map((run) => {
      const first = run[0];
      const last = run.at(-1);
      if (!first || !last) return '';
      const top = run.map((p, i) => `${i ? 'L' : 'M'}${round(p.x)},${round(p.y)}`).join('');
      return `${top}L${round(last.x)},${round(baseY)}L${round(first.x)},${round(baseY)}Z`;
    })
    .join('');
}

function round(n: number): number {
  return Math.round(n * 10) / 10;
}

/**
 * Columna de `x` a `x + width` que nace en `baseY` y llega a `endY` (por encima o por debajo):
 * el extremo del dato redondeado con radio `radius` y la base recta. Sin altura, vacío.
 */
export function barPath(x: number, baseY: number, endY: number, width: number, radius = 4): string {
  const height = Math.abs(endY - baseY);
  if (height < 0.5 || width <= 0) return '';
  const r = Math.min(radius, height, width / 2);
  const dir = endY < baseY ? 1 : -1;
  const [x0, x1, b, e] = [x, x + width, baseY, endY].map(round) as [number, number, number, number];
  const c = round(e + dir * r);
  return (
    `M${x0},${b}V${c}Q${x0},${e} ${round(x + r)},${e}` +
    `H${round(x + width - r)}Q${x1},${e} ${x1},${c}V${b}Z`
  );
}

/** Rectángulo SVG sin redondear (los tramos de en medio de una columna apilada). */
export function rectPath(x: number, y0: number, y1: number, width: number): string {
  if (Math.abs(y1 - y0) < 0.5 || width <= 0) return '';
  const [a, b, top, bottom] = [x, x + width, Math.min(y0, y1), Math.max(y0, y1)].map(round);
  return `M${a},${bottom}V${top}H${b}V${bottom}Z`;
}

/**
 * El mes al que lleva una tecla en un gráfico que se recorre con el teclado (`months` son los que
 * tienen dato). `undefined` si la tecla no mueve; sin mes activo, las flechas van al último.
 */
export function stepMonth(
  months: readonly number[],
  active: number | null,
  key: string,
): number | undefined {
  if (months.length === 0) return undefined;
  const current = active === null ? -1 : months.indexOf(active);
  switch (key) {
    case 'ArrowRight':
      return months[current < 0 ? months.length - 1 : Math.min(current + 1, months.length - 1)];
    case 'ArrowLeft':
      return months[current < 0 ? months.length - 1 : Math.max(current - 1, 0)];
    case 'Home':
      return months[0];
    case 'End':
      return months.at(-1);
    default:
      return undefined;
  }
}
