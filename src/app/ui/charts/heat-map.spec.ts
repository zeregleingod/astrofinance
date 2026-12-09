import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { ChartTooltip } from './chart-tooltip';
import { HeatMap, type HeatScale } from './heat-map';
import type { ChartSeries } from './line-chart';

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const rest = (): null[] => Array.from({ length: 10 }, () => null);

@Component({
  imports: [HeatMap],
  template: `
    <app-heat-map
      [series]="series()"
      [months]="months"
      label="Mapa"
      [scale]="scale()"
      [highlight]="highlight()"
      [tooltip]="tooltip"
    />
  `,
})
class Host {
  readonly months = MONTHS;
  readonly series = signal<ChartSeries[]>([
    { key: 'a', name: 'Vivienda', color: '#E9675A', values: [100, 50, ...rest()] },
    { key: 'b', name: 'Ocio', color: 'outline', values: [400, 400, ...rest()] },
  ]);
  readonly scale = signal<HeatScale>('row');
  readonly highlight = signal<string | null>(null);
  readonly tooltip = (row: number, month: number): ChartTooltip => ({
    title: `Fila ${row} mes ${month}`,
    rows: [],
  });
}

describe('HeatMap', () => {
  async function setup() {
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;
    const opacities = () =>
      [...element.querySelectorAll('rect.cell')].map((r) => Number(r.getAttribute('fill-opacity')));
    return { fixture, element, opacities };
  }

  it('un cuadro por fila y mes; los meses sin dato, rayados', async () => {
    const { element } = await setup();
    expect(element.querySelectorAll('rect.cell')).toHaveLength(4);
    expect(element.querySelectorAll('rect.empty')).toHaveLength(20);
  });

  it('cada fila se mide desde cero hasta su máximo, o todas con la misma escala', async () => {
    const { fixture, opacities } = await setup();
    expect(opacities()).toEqual([1, 0.55, 1, 1]);
    fixture.componentInstance.scale.set('all');
    await fixture.whenStable();
    expect(opacities()).toEqual([0.325, 0.213, 1, 1]);
  });

  it('las flechas recorren meses y filas y anuncian cada cuadro', async () => {
    const { fixture, element } = await setup();
    const frame = element.querySelector<HTMLElement>('[role="group"]');
    const live = () => element.querySelector('[aria-live]')?.textContent?.trim();
    frame?.dispatchEvent(new FocusEvent('focus'));
    await fixture.whenStable();
    expect(live()).toBe('Fila 0 mes 1.');
    frame?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    frame?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    await fixture.whenStable();
    expect(live()).toBe('Fila 1 mes 0.');
    expect(element.querySelector('.focus-ring')).not.toBeNull();
  });

  it('al resaltar una fila apaga las demás y al soltarla vuelve todo', async () => {
    const { fixture, element } = await setup();
    const dimmed = (selector: string) =>
      [...element.querySelectorAll(selector)].filter((r) => r.classList.contains('dimmed')).length;
    fixture.componentInstance.highlight.set('a');
    await fixture.whenStable();
    expect(dimmed('rect.cell')).toBe(2);
    expect(dimmed('rect.empty')).toBe(10);
    expect(dimmed('text.name')).toBe(1);
    fixture.componentInstance.highlight.set(null);
    await fixture.whenStable();
    expect(element.querySelectorAll('.dimmed')).toHaveLength(0);
  });
});
