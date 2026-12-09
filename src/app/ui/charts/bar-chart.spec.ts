import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { BarChart, type BarMode } from './bar-chart';
import type { ChartTooltip } from './chart-tooltip';
import type { ChartSeries } from './line-chart';

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const empty = (): (number | null)[] => Array.from({ length: 12 }, () => null);

@Component({
  imports: [BarChart],
  template: `
    <app-bar-chart
      [series]="series()"
      [mode]="mode()"
      [months]="months"
      label="Gráfico"
      [tooltip]="tooltip"
      [pickable]="pickable()"
      [highlight]="highlight()"
      (pick)="picked.set($event)"
    />
  `,
})
class Host {
  readonly months = MONTHS;
  readonly series = signal<ChartSeries[]>([]);
  readonly mode = signal<BarMode>('grouped');
  readonly pickable = signal(false);
  readonly picked = signal<number | null>(null);
  readonly highlight = signal<string | null>(null);
  readonly tooltip = (i: number): ChartTooltip => ({ title: `Mes ${i}`, rows: [] });
}

describe('BarChart', () => {
  async function setup(series: ChartSeries[], mode: BarMode, pickable = false) {
    const fixture = TestBed.createComponent(Host);
    fixture.componentInstance.series.set(series);
    fixture.componentInstance.mode.set(mode);
    fixture.componentInstance.pickable.set(pickable);
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;
    return { fixture, element, bars: () => [...element.querySelectorAll('path.bar')] };
  }

  const a = { key: 'a', name: 'A', color: 'income', values: [100, 200, ...empty().slice(2)] };
  const b = { key: 'b', name: 'B', color: '#E9675A', values: [50, null, ...empty().slice(2)] };

  it('agrupadas: una columna por serie y mes con dato, con su color', async () => {
    const { bars } = await setup([a, b], 'grouped');
    expect(bars()).toHaveLength(3);
    expect(bars().filter((p) => p.classList.contains('af-tone-income'))).toHaveLength(2);
    expect(bars().filter((p) => p.getAttribute('fill') === '#E9675A')).toHaveLength(1);
  });

  it('apiladas: un tramo por serie, uno encima de otro', async () => {
    const { bars } = await setup([a, b], 'stacked');
    expect(bars()).toHaveLength(3);
  });

  it('balance: los meses en negativo van en rojo y se escribe el mejor y el peor', async () => {
    const balance = {
      key: 'x',
      name: 'Balance',
      color: 'income',
      values: [100_00, -50_00, ...empty().slice(2)],
    };
    const { element, bars } = await setup([balance], 'diverging');
    expect(bars().map((p) => p.classList.contains('af-tone-negative'))).toEqual([false, true]);
    const labels = [...element.querySelectorAll('text.value')].map((t) => t.textContent?.trim());
    expect(labels).toHaveLength(2);
    expect(labels[0]).toContain('100,00');
    expect(labels[1]).toContain('-50,00');
  });

  it('con el teclado recorre los meses con dato y, si se puede elegir, Intro elige', async () => {
    const { fixture, element } = await setup([a], 'stacked', true);
    const frame = element.querySelector<HTMLElement>('[role="group"]');
    frame?.dispatchEvent(new FocusEvent('focus'));
    await fixture.whenStable();
    expect(element.querySelector('[aria-live]')?.textContent?.trim()).toBe('Mes 1.');
    frame?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    frame?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await fixture.whenStable();
    expect(fixture.componentInstance.picked()).toBe(0);
    expect(element.querySelector('.band')).not.toBeNull();
  });
  it('al resaltar una serie apaga las demás y al soltarla vuelve todo', async () => {
    const { fixture, bars } = await setup([a, b], 'stacked');
    const dimmed = () => bars().map((p) => p.classList.contains('dimmed'));
    expect(dimmed()).toEqual([false, false, false]);
    fixture.componentInstance.highlight.set('b');
    await fixture.whenStable();
    expect(dimmed()).toEqual([true, false, true]);
    fixture.componentInstance.highlight.set(null);
    await fixture.whenStable();
    expect(dimmed()).toEqual([false, false, false]);
  });
});

@Component({
  imports: [BarChart],
  template: `
    <app-bar-chart
      [series]="series"
      mode="stacked"
      [months]="months"
      label="Cuotas"
      [tooltip]="tooltip"
      [pending]="pending"
      [labels]="labels"
      [groups]="groups"
    />
  `,
})
class TimelineHost {
  readonly months = [...MONTHS, ...MONTHS];
  readonly series: ChartSeries[] = [
    {
      key: 'a',
      name: 'A',
      color: 'series-1',
      values: Array.from({ length: 24 }, (_, i) => (i < 14 ? 100 : null)),
    },
  ];
  readonly tooltip = (i: number): ChartTooltip => ({ title: `Mes ${i}`, rows: [] });
  readonly pending = (_key: string, month: number) => month >= 12;
  readonly labels = [{ month: 14, text: '−1,00 €' }];
  readonly groups = [
    { start: 0, label: '2026' },
    { start: 12, label: '2027' },
  ];
}

describe('BarChart con más de doce meses', () => {
  it('dibuja cada mes, aclara lo previsto, escribe las cifras y separa los años', async () => {
    const fixture = TestBed.createComponent(TimelineHost);
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;
    const bars = [...element.querySelectorAll('path.bar')];
    expect(bars).toHaveLength(14);
    expect(bars.filter((p) => p.classList.contains('pending'))).toHaveLength(2);
    // A 720 px no caben los 24 meses: uno de cada dos.
    expect(element.querySelectorAll('text.tick[text-anchor="middle"]')).toHaveLength(12);
    expect([...element.querySelectorAll('text.group')].map((t) => t.textContent?.trim())).toEqual([
      '2026',
      '2027',
    ]);
    expect(element.querySelectorAll('line.divider')).toHaveLength(1);
    expect(element.querySelector('text.value')?.textContent?.trim()).toBe('−1,00 €');
  });
});
