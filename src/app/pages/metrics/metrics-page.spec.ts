import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { DB_WORKER_FACTORY, DbService } from '@services/db/db-service';
import { inProcessDbWorker } from '../../../testing/in-process-db-worker';
import { CHART_VIEWS_STORAGE_KEY } from './chart-views';
import { MetricsPage } from './metrics-page';

describe('MetricsPage', () => {
  beforeEach(() => localStorage.removeItem(CHART_VIEWS_STORAGE_KEY));
  afterEach(() => localStorage.removeItem(CHART_VIEWS_STORAGE_KEY));

  async function setup({ demo }: { demo: boolean }) {
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: DB_WORKER_FACTORY, useValue: inProcessDbWorker }],
    });
    if (demo) await TestBed.inject(DbService).openDemo();
    const fixture = TestBed.createComponent(MetricsPage);
    await fixture.whenStable();
    return { fixture, element: fixture.nativeElement as HTMLElement };
  }

  // Sin `\s`: también casaría con el espacio duro que precede a «€».
  const text = (el: Element | null | undefined) =>
    el?.textContent?.replace(/[ \t\r\n]+/g, ' ').trim();

  /** El bloque «Por categoría»: el de subcategorías repite sus piezas. */
  const categoryBlock = (page: HTMLElement) =>
    page.querySelector('[aria-labelledby="metrics-category-title"]') as HTMLElement;
  const categoryNames = (element: HTMLElement) =>
    [...element.querySelectorAll('.category-tile .name')].map(text);
  const pills = (element: HTMLElement) =>
    [...element.querySelectorAll('.pill:not(.reference)')].map(text);

  it('muestra el estado vacío', async () => {
    const { element } = await setup({ demo: false });
    expect(text(element.querySelector('h2'))).toBe('Métricas');
    expect(text(element)).toContain('Todavía no hay movimientos.');
  });

  it('con la demo enseña los totales del mes, el gráfico y su tabla', async () => {
    const { element } = await setup({ demo: true });
    const kpis = [...element.querySelectorAll('.kpis:not(.categories) .name')].map(text);
    expect(kpis).toEqual(['Ingresos', 'Gastos', 'Ahorro', 'Balance']);
    expect(element.querySelector('app-line-chart [role="group"]')?.getAttribute('aria-label')).toBe(
      'Ingresos y gastos 2026',
    );
    const rows = [...element.querySelectorAll('app-chart-table tbody th')].map(text);
    expect(rows.slice(0, 3)).toEqual(['Ingresos', 'Gastos', 'Balance']);
  });

  it('lista las categorías de gasto, sin ingresos ni ahorro, y todas en el gráfico', async () => {
    const { element } = await setup({ demo: true });
    const names = categoryNames(element);
    expect(names).toContain('Variables');
    expect(names).not.toContain('Ingresos');
    expect(names).not.toContain('Ahorro');
    expect(pills(element)).toEqual(names);
    const pressed = [...element.querySelectorAll('.category-tile')].map((b) =>
      b.getAttribute('aria-pressed'),
    );
    expect(pressed.every((p) => p === 'true')).toBe(true);
  });

  it('al pulsar una tarjeta la quita del gráfico y al volver a pulsarla la pone', async () => {
    const { fixture, element } = await setup({ demo: true });
    const tile = element.querySelector<HTMLButtonElement>('.category-tile');
    const name = text(tile?.querySelector('.name'));
    tile?.click();
    await fixture.whenStable();
    expect(tile?.getAttribute('aria-pressed')).toBe('false');
    expect(pills(element)).not.toContain(name);

    tile?.click();
    await fixture.whenStable();
    expect(pills(element)).toContain(name);
  });

  it('con una sola categoría, el gráfico se titula con ella y enseña la media', async () => {
    const { fixture, element: page } = await setup({ demo: true });
    const element = categoryBlock(page);
    const removes = () => [...element.querySelectorAll<HTMLButtonElement>('.pill button')];
    while (removes().length > 1) {
      removes()[0]?.click();
      await fixture.whenStable();
    }
    const [last] = pills(element);
    expect(text(element.querySelector('.chart-head h4'))).toBe(`Gasto en ${last}`);
    expect(text(element.querySelector('.pill.reference'))).toBe('Media del año');

    removes()[0]?.click();
    await fixture.whenStable();
    expect(text(element.querySelector('.chart-empty'))).toContain(
      'No hay ninguna categoría en el gráfico.',
    );
  });

  /** Pulsa la opción del selector de tipo de gráfico con ese nombre. */
  async function choose(
    fixture: { whenStable(): Promise<unknown> },
    element: HTMLElement,
    name: string,
  ) {
    const option = [
      ...element.querySelectorAll<HTMLButtonElement>('mat-button-toggle button'),
    ].find((b) => text(b) === name);
    option?.click();
    await fixture.whenStable();
  }

  it('enseña la tasa de ahorro del año', async () => {
    const { element } = await setup({ demo: true });
    expect(text(element.querySelector('#metrics-savings-title'))).toBe('Tasa de ahorro de 2026');
    expect(text(element.querySelector('.savings-rate'))).toMatch(/^\d+\s%$/);
    expect(text(element.querySelector('.savings-detail'))).toContain('apartados de');
  });

  it('cambia el gráfico de ingresos y gastos y recuerda la elección', async () => {
    const { fixture, element } = await setup({ demo: true });
    const trend = () => element.querySelector('[aria-labelledby="metrics-trend-title"]');
    expect(trend()?.querySelector('app-line-chart')).not.toBeNull();

    await choose(fixture, element, 'Columnas');
    expect(trend()?.querySelector('app-bar-chart')).not.toBeNull();
    expect(trend()?.querySelector('app-line-chart')).toBeNull();

    await choose(fixture, element, 'Balance');
    expect(trend()?.querySelector('app-bar-chart [role="group"]')?.getAttribute('aria-label')).toBe(
      'Balance por mes 2026',
    );
    expect(text(trend()?.querySelector('.legend'))).toContain('Sale más de lo que entra');
    expect(JSON.parse(localStorage.getItem(CHART_VIEWS_STORAGE_KEY) ?? '{}').trend).toBe('balance');
  });

  it('abre con el tipo de gráfico guardado', async () => {
    localStorage.setItem(CHART_VIEWS_STORAGE_KEY, '{"trend":"columns","categories":"heatmap"}');
    const { element } = await setup({ demo: true });
    expect(
      element.querySelector('[aria-labelledby="metrics-trend-title"] app-bar-chart'),
    ).not.toBeNull();
    expect(element.querySelector('app-heat-map')).not.toBeNull();
  });

  it('en apiladas enseña el desglose del último mes y cambia al elegir otro', async () => {
    const { fixture, element: page } = await setup({ demo: true });
    const element = categoryBlock(page);
    await choose(fixture, element, 'Apiladas');
    expect(text(element.querySelector('.breakdown h5'))).toBe('Diciembre de 2026');
    expect(text(element.querySelector('.breakdown .subtitle'))).toBe('Gasto total');
    const names = [...element.querySelectorAll('.breakdown-name')].map(text);
    expect(names.length).toBe(categoryNames(element).length);

    const frame = element.querySelector<HTMLElement>('.stacked app-bar-chart [role="group"]');
    frame?.dispatchEvent(new FocusEvent('focus'));
    frame?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    frame?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await fixture.whenStable();
    expect(text(element.querySelector('.breakdown h5'))).toBe('Noviembre de 2026');

    element.querySelector<HTMLButtonElement>('.pill button')?.click();
    await fixture.whenStable();
    expect(text(element.querySelector('.breakdown .subtitle'))).toBe(
      'Suma de las categorías elegidas',
    );
  });

  it('el mapa de calor tiene una fila por categoría del gráfico y su escala', async () => {
    const { fixture, element: page } = await setup({ demo: true });
    const element = categoryBlock(page);
    await choose(fixture, element, 'Mapa de calor');
    const rows = element.querySelectorAll('app-heat-map text.name');
    expect(rows.length).toBe(pills(element).length);
    await choose(fixture, element, 'Misma escala');
    expect(JSON.parse(localStorage.getItem(CHART_VIEWS_STORAGE_KEY) ?? '{}').heatScale).toBe('all');
  });

  it('al pasar por una categoría el gráfico apaga las demás y al salir vuelve todo', async () => {
    const { fixture, element: page } = await setup({ demo: true });
    const element = categoryBlock(page);
    const lines = () => [...element.querySelectorAll('.by-category app-line-chart path.line')];
    const dimmed = () => lines().filter((l) => l.classList.contains('dimmed')).length;
    expect(lines().length).toBeGreaterThan(1);
    expect(dimmed()).toBe(0);

    const tile = element.querySelector<HTMLElement>('.category-tile');
    tile?.dispatchEvent(new MouseEvent('mouseenter'));
    await fixture.whenStable();
    expect(dimmed()).toBe(lines().length - 1);
    tile?.dispatchEvent(new MouseEvent('mouseleave'));
    await fixture.whenStable();
    expect(dimmed()).toBe(0);

    // Con el teclado, igual: al enfocar la leyenda del gráfico.
    const pill = element.querySelector<HTMLElement>('.pill:not(.reference)');
    pill?.dispatchEvent(new FocusEvent('focusin'));
    await fixture.whenStable();
    expect(dimmed()).toBe(lines().length - 1);
    pill?.dispatchEvent(new FocusEvent('focusout'));
    await fixture.whenStable();
    expect(dimmed()).toBe(0);
  });

  describe('por subcategoría', () => {
    const subBlock = (page: HTMLElement) =>
      page.querySelector('[aria-labelledby="metrics-subcategory-title"]') as HTMLElement;
    const pick = async (
      fixture: { whenStable(): Promise<unknown> },
      page: HTMLElement,
      category: string,
    ) => {
      const select = subBlock(page).querySelector('select') as HTMLSelectElement;
      const option = [...select.options].find((o) => text(o) === category);
      select.value = option?.value ?? '';
      select.dispatchEvent(new Event('change'));
      await fixture.whenStable();
    };

    it('enseña las subcategorías de la primera categoría y cambia al elegir otra', async () => {
      const { fixture, element: page } = await setup({ demo: true });
      const block = subBlock(page);
      expect(text(block.querySelector('select option:checked'))).toBe('Hipoteca y vivienda');
      expect(categoryNames(block)).toEqual([
        'Cuota hipoteca',
        'Seguros de la vivienda',
        'Impuestos',
      ]);
      expect(text(block.querySelector('.chart-head h4'))).toBe(
        'Gasto en Hipoteca y vivienda por subcategoría',
      );

      await pick(fixture, page, 'Variables');
      expect(categoryNames(block)).toHaveLength(10);
      // Solo las seis de más gasto tienen color propio y empiezan en el gráfico.
      expect(pills(block)).toHaveLength(6);
      const out = [...block.querySelectorAll('.category-tile[aria-pressed="false"]')].map((t) =>
        text(t.querySelector('.name')),
      );
      expect(out).toHaveLength(4);
      expect(pills(block)).not.toContain(out[0]);
      // Las categorías no cambian.
      expect(pills(categoryBlock(page)).length).toBe(categoryNames(categoryBlock(page)).length);
    });

    it('recuerda su tipo de gráfico aparte del de las categorías', async () => {
      const { fixture, element: page } = await setup({ demo: true });
      await choose(fixture, subBlock(page), 'Apiladas');
      expect(subBlock(page).querySelector('app-bar-chart')).not.toBeNull();
      expect(categoryBlock(page).querySelector('app-line-chart')).not.toBeNull();
      const stored = JSON.parse(localStorage.getItem(CHART_VIEWS_STORAGE_KEY) ?? '{}');
      expect(stored.subcategories).toBe('stacked');
      expect(stored.categories).toBe('lines');
    });
  });
});
