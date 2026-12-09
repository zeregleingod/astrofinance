import {
  DestroyRef,
  ElementRef,
  afterNextRender,
  inject,
  signal,
  type Signal,
} from '@angular/core';

/**
 * El ancho del elemento del componente, que se sigue con `ResizeObserver` para que el gráfico se
 * dibuje a su tamaño real (sin escalar el texto). Hasta medirlo, `initial`.
 */
export function injectChartWidth(initial = 720): Signal<number> {
  const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  const destroyRef = inject(DestroyRef);
  const width = signal(initial);
  afterNextRender(() => {
    const measure = () => {
      const w = Math.round(host.clientWidth);
      if (w > 0) width.set(w);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    destroyRef.onDestroy(() => observer.disconnect());
  });
  return width.asReadonly();
}
