import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { DB_WORKER_FACTORY, DbService } from '@services/db/db-service';
import { TODAY } from '@services/period/today';
import { inProcessDbWorker } from '../../../testing/in-process-db-worker';
import { FixedPaymentsPage } from './fixed-payments-page';

describe('FixedPaymentsPage', () => {
  async function setup({ demo, tab }: { demo: boolean; tab?: string }) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: DB_WORKER_FACTORY, useValue: inProcessDbWorker },
        { provide: TODAY, useValue: () => '2026-12-09' },
      ],
    });
    if (demo) await TestBed.inject(DbService).openDemo();
    const fixture = TestBed.createComponent(FixedPaymentsPage);
    if (tab) fixture.componentRef.setInput('pestana', tab);
    await fixture.whenStable();
    return { fixture, element: fixture.nativeElement as HTMLElement };
  }

  // Sin `\s`: también casaría con el espacio duro que precede a «€».
  const text = (el: Element | null | undefined) =>
    el?.textContent?.replace(/[ \t\r\n]+/g, ' ').trim();
  const all = (element: HTMLElement, selector: string) =>
    [...element.querySelectorAll(selector)].map(text);

  it('sin datos enseña el estado vacío', async () => {
    const { element } = await setup({ demo: false });
    expect(text(element.querySelector('h2'))).toBe('Suscripciones y financiaciones');
    expect(element.querySelector('.kpis')).toBeNull();
  });

  it('resume los pagos fijos y las financiaciones de la demo', async () => {
    const { element } = await setup({ demo: true });
    expect(all(element, '.kpi .label')).toEqual([
      'Pagos fijos activos',
      'Te cuestan al mes',
      'Financiaciones activas',
      'Pendiente de pagar',
    ]);
    expect(all(element, '.kpi .value').slice(0, 1)).toEqual(['8']);
    expect(text(element.querySelectorAll('.kpi .value')[2])).toBe('3');
  });

  it('en suscripciones avisa de los cambios de precio y marca si subió o bajó', async () => {
    const { element } = await setup({ demo: true });
    expect(text(element.querySelector('.notice h3'))).toBe('Cambios de precio en 2026');
    expect(element.querySelectorAll('.changes li')).toHaveLength(2);
    expect(text(element.querySelector('.suggest'))).toContain('«Nube Demo»');
    const streaming = [...element.querySelectorAll('.row')].find((r) =>
      text(r)?.startsWith('Streaming Demo'),
    );
    expect(text(streaming)).toContain('Subió 1,00');
    // La demo ya trae el cobro del 15 de diciembre: el próximo es el de enero.
    expect(text(streaming)).toContain('15 ene 2027');
    expect(all(element, '.group-title h3')).toEqual(['Suscripciones', 'Otros pagos fijos']);
  });

  it('despliega el historial de precio de una suscripción', async () => {
    const { fixture, element } = await setup({ demo: true });
    const row = element.querySelector<HTMLButtonElement>('.row');
    expect(row?.getAttribute('aria-expanded')).toBe('false');
    row?.click();
    await fixture.whenStable();
    expect(row?.getAttribute('aria-expanded')).toBe('true');
    expect(text(element.querySelector('.detail h4'))).toBe('Historial de precio');
  });

  it('al aceptar una sugerencia la añade a las suscripciones', async () => {
    const { fixture, element } = await setup({ demo: true });
    const accept = [...element.querySelectorAll<HTMLButtonElement>('.suggest button')].find(
      (b) => text(b) === 'Sí, añadirla',
    );
    accept?.click();
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve, 50));
    await fixture.whenStable();
    expect(element.querySelector('.suggest')).toBeNull();
    expect(text(element.querySelector('.answered'))).toBe(
      '«Nube Demo» añadida a tus suscripciones.',
    );
    expect(all(element, '.row .name')).toContain('Nube Demo');
  });

  it('en financiaciones enseña las cuotas pagadas y las pendientes de cada una', async () => {
    const { element } = await setup({ demo: true, tab: 'financiaciones' });
    expect(all(element, '.loan h4')).toEqual(['Portátil', 'Móvil', 'Hipoteca']);
    const laptop = element.querySelector('.loan');
    expect(text(laptop)).toContain('3 de 12 cuotas pagadas');
    expect(text(laptop)).toContain('dentro de 9 meses');
    expect(laptop?.querySelectorAll('.installments span.paid')).toHaveLength(3);
    expect(text(element.querySelector('details.ended summary'))).toBe('Terminadas (3)');
  });

  const hover = (el: Element | null | undefined, on: boolean) =>
    el?.dispatchEvent(new MouseEvent(on ? 'mouseenter' : 'mouseleave'));

  it('en suscripciones, al pasar por la leyenda o una fila, el gráfico apaga las demás', async () => {
    const { fixture, element } = await setup({ demo: true });
    const bars = () => [...element.querySelectorAll('app-bar-chart path.bar')];
    const lit = () => bars().filter((b) => !b.classList.contains('dimmed')).length;
    const total = bars().length;
    expect(lit()).toBe(total);

    const legend = element.querySelector('.legend li');
    hover(legend, true);
    await fixture.whenStable();
    const highlighted = lit();
    expect(highlighted).toBeGreaterThan(0);
    expect(highlighted).toBeLessThan(total);
    hover(legend, false);
    await fixture.whenStable();
    expect(lit()).toBe(total);

    // Con el teclado, al enfocar la fila de una suscripción.
    const row = element.querySelector<HTMLElement>('.list .row');
    row?.dispatchEvent(new FocusEvent('focus'));
    await fixture.whenStable();
    expect(lit()).toBeLessThan(total);
    row?.dispatchEvent(new FocusEvent('blur'));
    await fixture.whenStable();
    expect(lit()).toBe(total);
  });

  it('en financiaciones, al pasar por la leyenda o una tarjeta, el gráfico apaga las demás', async () => {
    const { fixture, element } = await setup({ demo: true, tab: 'financiaciones' });
    const bars = () => [...element.querySelectorAll('app-bar-chart path.bar')];
    const lit = () => bars().filter((b) => !b.classList.contains('dimmed')).length;
    const total = bars().length;

    const card = element.querySelector('article.loan');
    hover(card, true);
    await fixture.whenStable();
    expect(lit()).toBeGreaterThan(0);
    expect(lit()).toBeLessThan(total);
    hover(card, false);
    await fixture.whenStable();
    expect(lit()).toBe(total);

    const legend = element.querySelector('.legend li');
    hover(legend, true);
    await fixture.whenStable();
    expect(lit()).toBeLessThan(total);
    hover(legend, false);
    await fixture.whenStable();
    expect(lit()).toBe(total);
  });
});
