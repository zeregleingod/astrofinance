import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MATERIAL_ANIMATIONS } from '@angular/material/core';
import { provideRouter } from '@angular/router';
import { Viewport } from '@services/viewport/viewport';
import { DB_WORKER_FACTORY, DbService } from '@services/db/db-service';
import { inProcessDbWorker } from '../../../testing/in-process-db-worker';
import { TransactionsPage, WIDTHS_STORAGE_KEY } from './transactions-page';

describe('TransactionsPage', () => {
  /** `prepare` cambia la demo antes de abrir la página. */
  async function setup(demo: boolean, compact = false, prepare?: (db: DbService) => Promise<void>) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: DB_WORKER_FACTORY, useValue: inProcessDbWorker },
        { provide: MATERIAL_ANIMATIONS, useValue: { animationsDisabled: true } },
        { provide: Viewport, useValue: { compact: signal(compact), wide: signal(!compact) } },
      ],
    });
    if (demo) await TestBed.inject(DbService).openDemo();
    if (prepare) await prepare(TestBed.inject(DbService));
    const fixture = TestBed.createComponent(TransactionsPage);
    // La demo (un año) pasa de una tanda: se pintan todos para poder buscar cualquier fila.
    fixture.componentInstance.pageSize.set(1000);
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;

    // Las filas de los movimientos; las de sus submovimientos y devoluciones van aparte.
    const rows = () => [...element.querySelectorAll('tbody tr:not(.split-row):not(.refund-row)')];
    const refundRows = () => [...element.querySelectorAll('tbody tr.refund-row')];
    const splitRows = () => [...element.querySelectorAll('tbody tr.split-row')];
    const column = (index: number) => rows().map((r) => text(r.querySelectorAll('td')[index]));
    const header = (name: string) =>
      [...element.querySelectorAll('thead th')].find((th) => text(th) === name);
    const sortBy = async (name: string) => {
      header(name)?.querySelector('button')?.click();
      await fixture.whenStable();
    };
    const search = async (query: string) => {
      const input = element.querySelector<HTMLInputElement>('input[type="search"]');
      if (!input) throw new Error('Sin campo de búsqueda');
      input.value = query;
      input.dispatchEvent(new Event('input'));
      await fixture.whenStable();
    };
    /** Un campo de los filtros por su etiqueta. */
    const filterField = (label: string) => {
      const field = [...element.querySelectorAll('app-transaction-filters mat-form-field')].find(
        (f) => text(f.querySelector('mat-label')) === label,
      );
      const control = field?.querySelector<HTMLInputElement | HTMLSelectElement>('input, select');
      if (!control) throw new Error(`Sin filtro ${label}`);
      return control;
    };
    /** Escribe en un filtro o, si es un desplegable, elige la opción con ese texto. */
    const setFilter = async (label: string, value: string) => {
      const control = filterField(label);
      if (control instanceof HTMLSelectElement) {
        const option = [...control.options].find((o) => text(o) === value);
        if (!option) throw new Error(`Sin opción ${value} en ${label}`);
        control.value = option.value;
      } else {
        control.value = value;
      }
      control.dispatchEvent(new Event('input', { bubbles: true }));
      control.dispatchEvent(new Event('change', { bubbles: true }));
      await fixture.whenStable();
    };
    const filterOptions = (label: string) =>
      [...filterField(label).querySelectorAll('option')].map(text);
    const filterButton = (name: string) => {
      const found = [
        ...element.querySelectorAll<HTMLButtonElement>('app-transaction-filters button'),
      ].find((b) => text(b) === name);
      if (!found) throw new Error(`Sin botón ${name}`);
      return found;
    };
    const applyFilters = async () => {
      filterButton('Filtrar').click();
      await fixture.whenStable();
    };
    const caption = () => text(element.querySelector('caption'));
    const problems = () => text(element.querySelector('#filter-problems'));
    return {
      element,
      rows,
      splitRows,
      refundRows,
      column,
      header,
      sortBy,
      search,
      fixture,
      filterField,
      setFilter,
      filterOptions,
      filterButton,
      applyFilters,
      caption,
      problems,
    };
  }

  // Sin `\s`: también casaría con el espacio duro que precede a «€».
  const text = (el: Element | null | undefined) =>
    el?.textContent?.replace(/[ \t\r\n]+/g, ' ').trim();

  it('sin datos muestra el estado vacío', async () => {
    const { element } = await setup(false);
    expect(element.querySelector('table')).toBeNull();
    expect(element.textContent).toContain('Todavía no hay movimientos.');
  });

  it('muestra las columnas en orden, empezando por la fecha imputada', async () => {
    const { element } = await setup(true);
    expect([...element.querySelectorAll('thead th:not(.actions)')].map(text)).toEqual([
      'Fecha',
      'Cuenta',
      'Descripción',
      'Categoría',
      'Importe',
      'Observaciones',
    ]);
  });

  it('marca cada fila a la izquierda con el color de su categoría, como el resumen anual', async () => {
    const { rows, splitRows, refundRows } = await setup(true);
    const fill = (row: Element | undefined) =>
      row?.querySelector(':scope > td:first-child > .band rect')?.getAttribute('fill');

    expect(fill(rows().find((r) => text(r)?.includes('Alex - Cortinas')))).toBe('#9C3A00');
    expect(fill(rows().find((r) => text(r)?.includes('Nómina')))).toBe('#2E8B57');
    // Sin categoría, la banda queda sin color propio: la hoja de estilos pone el neutro.
    expect(fill(rows().find((r) => text(r)?.includes('Sin categoría')))).toBeNull();
    // Cada submovimiento, con el de la suya; las devoluciones ya llevan el de su gasto.
    expect(splitRows().map(fill)).toContain('#9C3A00');
    expect(refundRows().map((r) => r.querySelector('.band'))).toEqual(refundRows().map(() => null));
  });

  it('lista los movimientos de todos los meses, cada dato en su columna', async () => {
    const { element, rows, column, caption } = await setup(true);

    expect(caption()).toBe(`Movimientos (${rows().length})`);
    const months = new Set(column(0).map((date) => date?.slice(3, 10)));
    expect([...months].sort()).toEqual(
      Array.from({ length: 12 }, (_, i) => `${String(i + 1).padStart(2, '0')}/2026`),
    );
    const first = rows().find((r) => text(r)?.includes('Alex - Cortinas'));
    expect([...(first?.querySelectorAll('td:not(.actions)') ?? [])].map(text)).toEqual([
      // La fecha original va en la misma celda (y en su título) cuando difiere.
      '28/09/2026 (fecha modificada; original 03/10/2026)',
      'Cuenta principal',
      'Bizum recibido - Alex - Cortinas',
      'Variables › Hogar',
      '65,47 €',
      'Llega en octubre, pero devuelve un gasto de septiembre.',
    ]);
    expect(first?.querySelector('td')?.getAttribute('title')).toBe('Fecha original: 03/10/2026');

    const kitchen = rows().find((r) => text(r)?.includes('Financiación cocina'));
    expect(text(kitchen?.querySelectorAll('td')[3])).toBe(
      'Préstamos y financiaciones › Financiaciones',
    );
    expect(rows().some((r) => text(r.querySelectorAll('td')[3]) === 'Sin categoría')).toBe(true);
    // Las etiquetas (compartido, cuota…) no se enseñan, de momento.
    expect(rows().some((r) => r.querySelector('.badge'))).toBe(false);

    for (const cell of element.querySelectorAll('td.num')) {
      expect(cell.classList.contains('negative'), text(cell)).toBe(text(cell)?.startsWith('-'));
    }
  });

  it('distingue la fecha solo cuando el usuario la ha cambiado', async () => {
    const { rows } = await setup(true);
    const booked = rows().map((r) => r.querySelectorAll('td')[0]);
    const changed = booked.filter((cell) => cell?.classList.contains('date-changed'));

    expect(changed.map(text)).toContain('28/09/2026 (fecha modificada; original 03/10/2026)');
    expect(changed.every((cell) => text(cell)?.includes('(fecha modificada; original'))).toBe(true);
    const unchanged = booked.find((cell) => !cell?.classList.contains('date-changed'));
    expect(text(unchanged)).toMatch(/^\d{2}\/\d{2}\/\d{4}$/);
  });

  it('muestra el texto completo al pasar el ratón por celdas y cabeceras', async () => {
    const { element, rows } = await setup(true);
    const cells = rows()
      .find((r) => text(r)?.includes('Alex - Cortinas'))
      ?.querySelectorAll('td');
    expect(cells?.[2]?.getAttribute('title')).toBe('Bizum recibido - Alex - Cortinas');
    expect(cells?.[3]?.getAttribute('title')).toBe('Variables › Hogar');
    expect(cells?.[5]?.getAttribute('title')).toBe(
      'Llega en octubre, pero devuelve un gasto de septiembre.',
    );
    expect(
      [...element.querySelectorAll('thead th button')].map((b) => b.getAttribute('title')),
    ).toContain('Observaciones');
  });

  describe('ordenación', () => {
    it('empieza por fecha descendente y lo anuncia con aria-sort', async () => {
      const { column, header } = await setup(true);
      const dates = column(0).map((d) => d?.slice(0, 10).split('/').reverse().join('-'));
      expect(dates).toEqual([...dates].sort().reverse());
      expect(header('Fecha')?.getAttribute('aria-sort')).toBe('descending');
      expect(header('Importe')?.getAttribute('aria-sort')).toBe('none');
    });

    it('ordena por la columna pulsada, ascendente y luego descendente', async () => {
      const { column, header, sortBy } = await setup(true);
      const amounts = () =>
        column(4).map((a) =>
          Number(
            a
              ?.replace(/[^\d,-]/g, '')
              .replace('.', '')
              .replace(',', '.'),
          ),
        );

      await sortBy('Importe');
      expect(header('Importe')?.getAttribute('aria-sort')).toBe('ascending');
      expect(header('Fecha')?.getAttribute('aria-sort')).toBe('none');
      expect(amounts()).toEqual([...amounts()].sort((a, b) => a - b));

      await sortBy('Importe');
      expect(header('Importe')?.getAttribute('aria-sort')).toBe('descending');
      expect(amounts()).toEqual([...amounts()].sort((a, b) => b - a));
    });

    it('ordena textos alfabéticamente', async () => {
      const { column, sortBy } = await setup(true);
      await sortBy('Descripción');
      const descriptions = column(2) as string[];
      expect(descriptions).toEqual(
        [...descriptions].sort((a, b) =>
          a.localeCompare(b, 'es', { sensitivity: 'base', numeric: true }),
        ),
      );
    });
  });

  describe('orden de las columnas', () => {
    const headers = (element: HTMLElement) =>
      [...element.querySelectorAll('thead th:not(.actions)')].map(text);
    const press = async (
      fixture: { whenStable(): Promise<unknown> },
      th: Element | undefined,
      key: string,
    ) => {
      th?.querySelector('button')?.dispatchEvent(
        new KeyboardEvent('keydown', { key, altKey: true, bubbles: true, cancelable: true }),
      );
      await fixture.whenStable();
    };

    it('al soltar una cabecera arrastrada mueve la columna y sus celdas', async () => {
      const { element, rows, fixture } = await setup(true);
      const cells = () =>
        [
          ...(rows()
            .find((r) => text(r)?.includes('Alex - Cortinas'))
            ?.querySelectorAll('td') ?? []),
        ].map(text);

      fixture.debugElement
        .query((el) => el.name === 'tr' && el.parent?.name === 'thead')
        .triggerEventHandler('cdkDropListDropped', { previousIndex: 4, currentIndex: 0 });
      await fixture.whenStable();

      expect(headers(element).slice(0, 3)).toEqual(['Importe', 'Fecha', 'Cuenta']);
      expect(cells().slice(0, 3)).toEqual([
        '65,47 €',
        '28/09/2026 (fecha modificada; original 03/10/2026)',
        'Cuenta principal',
      ]);
      expect(element.querySelectorAll('colgroup col')[0]?.classList.contains('col-amount')).toBe(
        true,
      );
    });

    it('con Alt + flecha mueve la columna y conserva el foco', async () => {
      const { element, header, fixture } = await setup(true);
      header('Fecha')?.querySelector('button')?.focus();

      await press(fixture, header('Fecha'), 'ArrowRight');
      expect(headers(element).slice(0, 2)).toEqual(['Cuenta', 'Fecha']);
      expect(document.activeElement).toBe(header('Fecha')?.querySelector('button'));

      await press(fixture, header('Fecha'), 'ArrowLeft');
      await press(fixture, header('Fecha'), 'ArrowLeft');
      expect(headers(element).slice(0, 2)).toEqual(['Fecha', 'Cuenta']);
    });

    it('se mantiene al filtrar', async () => {
      const { element, header, fixture, setFilter, applyFilters, caption } = await setup(true);
      const before = caption();

      await press(fixture, header('Observaciones'), 'ArrowLeft');
      await setFilter('Cuenta', 'Cuenta principal');
      await applyFilters();

      expect(caption()).not.toBe(before);
      expect(headers(element).slice(-2)).toEqual(['Observaciones', 'Importe']);
    });
  });

  describe('anchos de las columnas (ADR-0036)', () => {
    afterEach(() => localStorage.removeItem(WIDTHS_STORAGE_KEY));

    const headers = (element: HTMLElement) =>
      [...element.querySelectorAll('thead th[data-key]')].map(text);
    const separators = (element: HTMLElement) => [
      ...element.querySelectorAll<HTMLElement>('thead [role="separator"]'),
    ];

    it('cada cabecera menos la última tiene su borde para cambiar el ancho, accesible', async () => {
      const { element, header } = await setup(true);
      const all = separators(element);

      expect(all).toHaveLength(element.querySelectorAll('thead th[data-key]').length - 1);
      expect(header('Observaciones')?.querySelector('[role="separator"]')).toBeNull();
      const account = header('Cuenta')?.querySelector('[role="separator"]');
      expect(account?.getAttribute('aria-label')).toBe('Ancho de la columna: Cuenta');
      expect(account?.getAttribute('aria-orientation')).toBe('vertical');
      expect(account?.getAttribute('tabindex')).toBe('0');
      expect(account?.getAttribute('aria-valuemin')).toBe('64');
      expect(
        text(element.querySelector(`#${account?.getAttribute('aria-describedby')}`)),
      ).toContain('Con las flechas cambia el ancho');
    });

    it('los anchos guardados se aplican; con Inicio vuelven los de siempre', async () => {
      localStorage.setItem(
        WIDTHS_STORAGE_KEY,
        JSON.stringify({ account: 90, notes: 260, description: 999 }),
      );
      const { element, header, fixture } = await setup(true);
      const host = element;

      expect(host.style.getPropertyValue('--col-account-width')).toBe('90px');
      expect(host.style.getPropertyValue('--col-notes-width')).toBe('260px');
      // La descripción no tiene ancho propio: se queda con el resto.
      expect(host.style.getPropertyValue('--col-description-width')).toBe('');

      const separator = header('Cuenta')?.querySelector<HTMLElement>('[role="separator"]');
      separator?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
      await fixture.whenStable();

      expect(host.style.getPropertyValue('--col-account-width')).toBe('');
      expect(host.style.getPropertyValue('--col-notes-width')).toBe('');
      expect(localStorage.getItem(WIDTHS_STORAGE_KEY)).toBeNull();
    });

    it('el doble clic en un borde también los restablece', async () => {
      localStorage.setItem(WIDTHS_STORAGE_KEY, JSON.stringify({ category: 300 }));
      const { element, header, fixture } = await setup(true);
      expect(element.style.getPropertyValue('--col-category-width')).toBe('300px');

      header('Fecha')
        ?.querySelector('[role="separator"]')
        ?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      await fixture.whenStable();

      expect(element.style.getPropertyValue('--col-category-width')).toBe('');
    });

    it('agarrar el borde no empieza a reordenar ni ordena la columna', async () => {
      const { element, header, fixture } = await setup(true);
      const before = headers(element);
      const sort = header('Cuenta')?.getAttribute('aria-sort');
      const separator = header('Cuenta')?.querySelector<HTMLElement>('[role="separator"]');
      const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
      const stop = vi.spyOn(down, 'stopPropagation');

      separator?.dispatchEvent(down);
      separator?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await fixture.whenStable();

      expect(stop).toHaveBeenCalled();
      expect(headers(element)).toEqual(before);
      expect(header('Cuenta')?.getAttribute('aria-sort')).toBe(sort);
    });
  });

  describe('búsqueda', () => {
    it('filtra al escribir, sin tildes ni mayúsculas, y actualiza el recuento', async () => {
      const { element, rows, search } = await setup(true);
      const total = rows().length;

      await search('FINANCIACION');

      expect(rows().length).toBeGreaterThan(0);
      expect(rows().length).toBeLessThan(total);
      expect(rows().every((r) => /financiaci/i.test(text(r) ?? ''))).toBe(true);
      expect(text(element.querySelector('caption'))).toBe(
        `Movimientos (${rows().length} de ${total})`,
      );
    });

    it('avisa si nada coincide y se puede borrar', async () => {
      const { element, rows, search, fixture } = await setup(true);
      const total = rows().length;

      await search('no existe ningún movimiento así');
      expect(text(element.querySelector('tbody'))).toBe(
        'Ningún movimiento coincide con la búsqueda o los filtros.',
      );

      element.querySelector<HTMLButtonElement>('button[aria-label="Borrar búsqueda"]')?.click();
      await fixture.whenStable();
      expect(rows().length).toBe(total);
      expect(element.querySelector<HTMLInputElement>('input[type="search"]')?.value).toBe('');
    });

    it('mantiene el orden elegido al filtrar', async () => {
      const { column, sortBy, search } = await setup(true);
      await sortBy('Importe');
      await search('bizum');
      const amounts = column(4).map((a) =>
        Number(
          a
            ?.replace(/[^\d,-]/g, '')
            .replace('.', '')
            .replace(',', '.'),
        ),
      );
      expect(amounts.length).toBeGreaterThan(1);
      expect(amounts).toEqual([...amounts].sort((a, b) => a - b));
    });
  });

  describe('filtros', () => {
    /** Las fechas de la columna «Fecha» como `AAAA-MM-DD`. */
    const dates = (cells: (string | undefined)[]) =>
      cells.map((d) => d?.slice(0, 10).split('/').reverse().join('-') ?? '');
    const amounts = (cells: (string | undefined)[]) =>
      cells.map((a) =>
        Math.abs(
          Number(
            a
              ?.replace(/[^\d,-]/g, '')
              .replace('.', '')
              .replace(',', '.'),
          ),
        ),
      );

    it('ofrece en cada desplegable lo que hay en los movimientos, y «todos» por defecto', async () => {
      const { filterOptions, filterField } = await setup(true);

      expect(filterOptions('Año')).toEqual(['Todos', '2026']);
      // Las etiquetas no se filtran, de momento.
      expect(() => filterOptions('Etiqueta')).toThrow();
      expect(filterOptions('Categoría')).toContain('Variables');
      expect(filterOptions('Categoría').at(-1)).toBe('Sin categoría');
      expect(filterOptions('Subcategoría')).toContain('Variables › Comida');
      expect(filterOptions('Cuenta')).toContain('Cuenta principal');
      for (const label of ['Año', 'Desde', 'Hasta', 'Categoría', 'Importe mínimo']) {
        expect(filterField(label).value, label).toBe('');
      }
    });

    it('no filtra hasta pulsar «Filtrar»', async () => {
      const { rows, setFilter, applyFilters, caption, column } = await setup(true);
      const total = rows().length;

      await setFilter('Categoría', 'Variables');
      await setFilter('Importe mínimo', '50');
      expect(rows().length).toBe(total);
      expect(caption()).toBe(`Movimientos (${total})`);

      await applyFilters();

      expect(rows().length).toBeGreaterThan(0);
      expect(rows().length).toBeLessThan(total);
      expect(caption()).toBe(`Movimientos (${rows().length} de ${total})`);
      expect(column(3).every((place) => place?.startsWith('Variables'))).toBe(true);
      expect(Math.min(...amounts(column(4)))).toBeGreaterThanOrEqual(50);
    });

    it('filtra por rango de fechas, con los extremos incluidos', async () => {
      const { rows, setFilter, applyFilters, column } = await setup(true);

      await setFilter('Desde', '01/08/2026');
      await setFilter('Hasta', '31/08/2026');
      await applyFilters();

      const shown = dates(column(0));
      expect(shown.length).toBeGreaterThan(0);
      expect(shown.every((date) => date >= '2026-08-01' && date <= '2026-08-31')).toBe(true);
      expect(rows().length).toBe(shown.length);
    });

    it('filtra por subcategoría e importe máximo, y por lo que no tiene categoría', async () => {
      const { rows, setFilter, applyFilters, column, filterButton, fixture } = await setup(true);

      await setFilter('Subcategoría', 'Variables › Comida');
      await setFilter('Importe máximo', '20,00');
      await applyFilters();
      expect(rows().length).toBeGreaterThan(0);
      expect(new Set(column(3))).toEqual(new Set(['Variables › Comida']));
      expect(Math.max(...amounts(column(4)))).toBeLessThanOrEqual(20);

      filterButton('Limpiar').click();
      await fixture.whenStable();
      await setFilter('Categoría', 'Sin categoría');
      await applyFilters();
      expect(rows().length).toBeGreaterThan(0);
      expect(new Set(column(3))).toEqual(new Set(['Sin categoría']));
    });

    it('al elegir categoría, las subcategorías son solo las suyas', async () => {
      const { setFilter, filterOptions, filterField } = await setup(true);

      await setFilter('Subcategoría', 'Variables › Comida');
      await setFilter('Categoría', 'Variables');
      expect(filterOptions('Subcategoría')).toContain('Comida');
      expect(filterOptions('Subcategoría').some((option) => option?.includes('›'))).toBe(false);
      expect(text(filterField('Subcategoría').querySelector('option:checked'))).toBe('Comida');

      // Una subcategoría de otra categoría deja de estar elegida.
      await setFilter('Categoría', 'Ingresos');
      expect(filterField('Subcategoría').value).toBe('');
    });

    it('con datos que no valen lo explica y no cambia la lista', async () => {
      const { rows, setFilter, applyFilters, problems, caption } = await setup(true);
      const total = rows().length;

      await setFilter('Desde', '01/09/2026');
      await setFilter('Hasta', '01/08/2026');
      await setFilter('Importe mínimo', 'mucho');
      await applyFilters();

      expect(problems()).toContain('La fecha «Hasta» no puede ser anterior a la fecha «Desde».');
      expect(problems()).toContain('Escribe el importe con números, por ejemplo 12,50.');
      expect(caption()).toBe(`Movimientos (${total})`);

      await setFilter('Hasta', '30/09/2026');
      await setFilter('Importe mínimo', '100');
      await setFilter('Importe máximo', '50');
      expect(problems()).toBe('El importe máximo no puede ser menor que el mínimo.');
    });

    it('las fechas se pueden escribir a mano o elegir en el calendario', async () => {
      const { element, setFilter, applyFilters, column, filterField, fixture } = await setup(true);

      // Escrita sin ceros y con guiones: al salir del campo queda como dd/mm/aaaa.
      await setFilter('Desde', '1-9-2026');
      expect(filterField('Desde').value).toBe('01/09/2026');
      await applyFilters();
      expect(dates(column(0)).every((date) => date >= '2026-09-01')).toBe(true);

      const toggles = element.querySelectorAll<HTMLButtonElement>('mat-datepicker-toggle button');
      expect([...toggles].map((toggle) => toggle.getAttribute('aria-label'))).toEqual([
        'Abrir el calendario',
        'Abrir el calendario',
      ]);
      // El calendario se abre por el mes de la fecha que ya hay en el campo.
      await setFilter('Hasta', '30/09/2026');
      toggles[1]?.click();
      await fixture.whenStable();
      const day = [...document.querySelectorAll<HTMLElement>('.mat-calendar-body-cell')].find(
        (cell) => cell.getAttribute('aria-label') === '15 de septiembre de 2026',
      );
      if (!day) throw new Error('Sin el día 15 en el calendario');
      day.click();
      await fixture.whenStable();

      expect(filterField('Hasta').value).toBe('15/09/2026');
      await applyFilters();
      const shown = dates(column(0));
      expect(shown.length).toBeGreaterThan(0);
      expect(shown.every((date) => date >= '2026-09-01' && date <= '2026-09-15')).toBe(true);
    });

    it('una fecha que no se entiende se avisa, no filtra y se borra al limpiar', async () => {
      const { rows, setFilter, applyFilters, problems, filterField, filterButton, fixture } =
        await setup(true);
      const total = rows().length;

      await setFilter('Desde', 'ayer');
      expect(problems()).toBe('Escribe la fecha como dd/mm/aaaa, por ejemplo 01/08/2026.');
      expect(filterField('Desde').getAttribute('aria-invalid')).toBe('true');
      await applyFilters();
      expect(rows().length).toBe(total);

      filterButton('Limpiar').click();
      await fixture.whenStable();
      expect(filterField('Desde').value).toBe('');
      expect(problems()).toBe('');
    });

    it('se combina con la búsqueda', async () => {
      const { rows, setFilter, applyFilters, search, caption } = await setup(true);
      const total = rows().length;

      await setFilter('Categoría', 'Variables');
      await applyFilters();
      const filtered = rows().length;
      await search('supermercado');

      expect(rows().length).toBeGreaterThan(0);
      expect(rows().length).toBeLessThan(filtered);
      expect(caption()).toBe(`Movimientos (${rows().length} de ${total})`);
    });

    it('llegar con ?mes= filtra por las fechas de ese mes y lo enseña en los filtros', async () => {
      const { fixture, column, filterField, filterButton, rows } = await setup(true);
      const total = rows().length;

      fixture.componentRef.setInput('mes', '2026-07');
      await fixture.whenStable();

      expect(filterField('Desde').value).toBe('01/07/2026');
      expect(filterField('Hasta').value).toBe('31/07/2026');
      expect(new Set(dates(column(0)).map((date) => date.slice(0, 7)))).toEqual(
        new Set(['2026-07']),
      );

      filterButton('Limpiar').click();
      await fixture.whenStable();
      expect(rows().length).toBe(total);
      expect(filterField('Desde').value).toBe('');
    });
  });

  describe('llegar desde un total del resumen', () => {
    it('enseña justo los movimientos que forman el total, sin filtrar por fechas', async () => {
      const { element, fixture, rows, caption, filterField } = await setup(true);
      const total = rows().length;
      const ids = await TestBed.inject(DbService).summaryTransactionIds(
        { period: '2026-09', total: 'gastos' },
        1,
      );

      fixture.componentRef.setInput('mes', '2026-09');
      fixture.componentRef.setInput('origen', 'gastos');
      await fixture.whenStable();

      expect(text(element.querySelector('.origin'))).toContain(
        'Del resumen: Gastos de septiembre de 2026',
      );
      expect(rows().length).toBe(ids.length);
      expect(caption()).toBe(`Movimientos (${ids.length} de ${total})`);
      // Hay Bizums que suman en un mes aunque lleguen en otro: no se acota por fechas.
      expect(filterField('Desde').value).toBe('');
    });

    it('lo pendiente de cobrar son gastos compartidos', async () => {
      const { fixture, rows } = await setup(true);
      fixture.componentRef.setInput('mes', '2026-09');
      fixture.componentRef.setInput('origen', 'pendiente');
      await fixture.whenStable();

      const db = TestBed.inject(DbService);
      const ids = new Set(
        await db.summaryTransactionIds({ period: '2026-09', total: 'pendiente' }, 1),
      );
      const pending = (await db.allTransactions(1)).filter((tx) => ids.has(tx.id));
      expect(rows().length).toBe(pending.length);
      expect(pending.length).toBeGreaterThan(0);
      expect(pending.every((tx) => tx.shared)).toBe(true);
    });

    it('el origen se quita y vuelven todos los movimientos', async () => {
      const { element, fixture, rows } = await setup(true);
      const total = rows().length;
      fixture.componentRef.setInput('mes', '2026-09');
      fixture.componentRef.setInput('origen', 'ingresos');
      await fixture.whenStable();
      expect(rows().length).toBeLessThan(total);

      element.querySelector<HTMLButtonElement>('.origin button')?.click();
      await fixture.whenStable();

      expect(element.querySelector('.origin')).toBeNull();
      expect(rows().length).toBe(total);
    });

    it('un total desconocido se ignora y queda el filtro del mes', async () => {
      const { element, fixture, filterField } = await setup(true);
      fixture.componentRef.setInput('mes', '2026-09');
      fixture.componentRef.setInput('origen', 'otros');
      await fixture.whenStable();

      expect(element.querySelector('.origin')).toBeNull();
      expect(filterField('Desde').value).toBe('01/09/2026');
    });
  });

  describe('listas largas', () => {
    it('pinta los movimientos por tandas y deja pedir más', async () => {
      const { element, rows, fixture, caption, search } = await setup(true);
      const total = rows().length;
      const more = () => element.querySelector<HTMLButtonElement>('button.more');
      expect(more()).toBeNull();

      fixture.componentInstance.pageSize.set(50);
      await fixture.whenStable();

      expect(rows().length).toBe(50);
      // El recuento es el de todos los que cumplen, no el de los pintados.
      expect(caption()).toBe(`Movimientos (${total})`);
      expect(text(more())).toBe(`Mostrar más movimientos (quedan ${total - 50})`);

      more()?.click();
      await fixture.whenStable();
      expect(rows().length).toBe(100);

      // Al cambiar lo que se busca se vuelve a la primera tanda.
      await search('demo');
      expect(rows().length).toBeLessThanOrEqual(50);
    });
  });

  describe('vista compacta o detallada', () => {
    const viewButton = (element: HTMLElement, name: string) => {
      const found = [...element.querySelectorAll<HTMLButtonElement>('.view-toggle button')].find(
        (b) => text(b) === name,
      );
      if (!found) throw new Error(`Sin botón ${name}`);
      return found;
    };

    it('empieza en la compacta, con la tabla', async () => {
      const { element } = await setup(true);
      expect(viewButton(element, 'Compacta').getAttribute('aria-checked')).toBe('true');
      expect(viewButton(element, 'Detallada').getAttribute('aria-checked')).toBe('false');
      expect(element.querySelector('table')).not.toBeNull();
      expect(element.querySelector('app-transaction-cards')).toBeNull();
    });

    it('en la detallada, una ficha por movimiento con el orden en un desplegable', async () => {
      const { element, fixture, rows } = await setup(true);
      const total = rows().length;

      viewButton(element, 'Detallada').click();
      await fixture.whenStable();
      expect(viewButton(element, 'Detallada').getAttribute('aria-checked')).toBe('true');
      expect(element.querySelector('table')).toBeNull();
      expect(element.querySelector('app-transaction-cards.detailed')).not.toBeNull();
      expect(element.querySelectorAll('app-transaction-cards li.card')).toHaveLength(total);
      expect(element.querySelector('.sort-bar select')).not.toBeNull();

      viewButton(element, 'Compacta').click();
      await fixture.whenStable();
      expect(element.querySelector('table')).not.toBeNull();
    });

    it('sin sitio para la tabla no se ofrece: siempre fichas', async () => {
      const { element } = await setup(true, true);
      expect(element.querySelector('.view-toggle')).toBeNull();
      expect(element.querySelector('app-transaction-cards.detailed')).toBeNull();
    });
  });

  describe('en móvil', () => {
    const cards = (element: HTMLElement) => [
      ...element.querySelectorAll('app-transaction-cards li.card'),
    ];
    const amounts = (element: HTMLElement) =>
      cards(element).map((card) => text(card.querySelector('.total')));

    it('enseña una tarjeta por movimiento en lugar de la tabla', async () => {
      const { element } = await setup(true, true);
      expect(element.querySelector('table')).toBeNull();
      const list = cards(element);
      expect(list.length).toBeGreaterThan(0);
      expect(text(element.querySelector('app-transaction-cards h3'))).toBe(
        `Movimientos (${list.length})`,
      );
      // Cada tarjeta lleva el concepto, el importe, la fecha y la categoría.
      const first = list[0];
      expect(text(first?.querySelector('.description'))).not.toBe('');
      expect(text(first?.querySelector('.total'))).toMatch(/€$/);
      expect(text(first?.querySelector('.date'))).toMatch(/^\d{2}\/\d{2}\/\d{4}/);
    });

    it('pliega los filtros tras un botón y los vuelve a plegar al filtrar', async () => {
      const { element, fixture, setFilter, applyFilters } = await setup(true, true);
      const toggle = element.querySelector<HTMLButtonElement>('button.filters-toggle');
      const filters = () => element.querySelector<HTMLElement>('app-transaction-filters');
      if (!toggle) throw new Error('Sin botón de filtros');
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      expect(filters()?.hidden).toBe(true);

      toggle.click();
      await fixture.whenStable();
      expect(toggle.getAttribute('aria-expanded')).toBe('true');
      expect(filters()?.hidden).toBe(false);

      await setFilter('Importe mínimo', '100');
      await applyFilters();
      expect(filters()?.hidden).toBe(true);
      expect(document.activeElement).toBe(toggle);
      expect(text(toggle)).toContain('(activos)');
    });

    it('ordena con el desplegable y el botón de dirección', async () => {
      const { element, fixture } = await setup(true, true);
      const select = element.querySelector<HTMLSelectElement>('.sort-bar select');
      const direction = element.querySelector<HTMLButtonElement>('.sort-bar button');
      if (!select || !direction) throw new Error('Sin controles de orden');
      expect(direction.getAttribute('aria-label')).toBe('Orden descendente');

      select.value = 'amount';
      select.dispatchEvent(new Event('change'));
      await fixture.whenStable();
      const cents = (value: string | undefined) =>
        Number((value ?? '').replace(/[^\d,-]/g, '').replace(',', '.'));
      const desc = amounts(element).map(cents);
      expect(desc).toEqual([...desc].sort((a, b) => b - a));

      direction.click();
      await fixture.whenStable();
      expect(direction.getAttribute('aria-label')).toBe('Orden ascendente');
      const asc = amounts(element).map(cents);
      expect(asc).toEqual([...asc].sort((a, b) => a - b));
    });
  });

  describe('edición', () => {
    const dialog = () => document.querySelector('mat-dialog-container');
    /** Un campo del diálogo por su etiqueta. */
    const dialogField = (label: string) => {
      const field = [...(dialog()?.querySelectorAll('mat-form-field') ?? [])].find(
        (f) => text(f.querySelector('mat-label')) === label,
      );
      const control = field?.querySelector<
        HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
      >('input, select, textarea');
      if (!control) throw new Error(`Sin campo ${label}`);
      return control;
    };
    /** Escribe en un campo del diálogo o, si es un desplegable, elige la opción con ese texto. */
    const type = (label: string, value: string) => {
      const control = dialogField(label);
      if (control instanceof HTMLSelectElement) {
        const option = [...control.options].find((o) => text(o) === value);
        if (!option) throw new Error(`Sin opción ${value} en ${label}`);
        control.value = option.value;
      } else {
        control.value = value;
      }
      control.dispatchEvent(new Event('input', { bubbles: true }));
      control.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const dialogButton = (name: string) => {
      const found = [...(dialog()?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find(
        (b) => text(b) === name,
      );
      if (!found) throw new Error(`Sin botón ${name}`);
      return found;
    };

    async function open(description: string, compact = false) {
      const page = await setup(true, compact);
      const settled = async (assertion: () => void) => {
        await vi.waitFor(
          async () => {
            await page.fixture.whenStable();
            assertion();
          },
          { timeout: 5000 },
        );
      };
      const container = compact ? '.card' : 'tbody tr';
      const button = [...page.element.querySelectorAll(container)]
        .find((r) => text(r)?.includes(description))
        ?.querySelector<HTMLButtonElement>('button.edit');
      if (!button) throw new Error(`Sin botón de editar para ${description}`);
      button.click();
      await settled(() => expect(dialog()).not.toBeNull());
      return { ...page, button, settled };
    }

    it('cada fila tiene su botón de editar, que dice qué movimiento es', async () => {
      const { button } = await open('Gasolinera Demo');

      expect(button.getAttribute('aria-label')).toMatch(
        /^Editar movimiento: Gasolinera Demo, \d\d\/\d\d\/2026$/,
      );
      expect(text(dialog()?.querySelector('h2'))).toBe('Editar movimiento');
      expect((dialogField('Descripción') as HTMLInputElement).value).toBe('Gasolinera Demo');
      expect(text(dialog()?.querySelector('.facts'))).toMatch(/-55,00\s€/);
    });

    it('guarda el concepto, la categoría y las observaciones', async () => {
      const { rows, settled } = await open('Gasolinera Demo');

      type('Descripción', '  Gasolina del coche ');
      type('Categoría', 'Variables › Ocio');
      type('Observaciones', 'Viaje a la playa');
      dialogButton('Guardar').click();

      await settled(() => expect(dialog()).toBeNull());
      await settled(() =>
        expect(rows().some((r) => text(r)?.includes('Gasolina del coche'))).toBe(true),
      );
      const row = rows().find((r) => text(r)?.includes('Gasolina del coche'));
      const cells = [...(row?.querySelectorAll('td') ?? [])].map(text);
      expect(cells[3]).toBe('Variables › Ocio');
      expect(cells[5]).toBe('Viaje a la playa');
      const saved = (await TestBed.inject(DbService).allTransactions(1)).find(
        (tx) => tx.description === 'Gasolina del coche',
      );
      expect(saved).toMatchObject({ subcategoryName: 'Ocio', note: 'Viaje a la playa' });
    });

    it('imputa el movimiento a otra fecha, y avisa si lo escrito no es una fecha', async () => {
      const { rows, settled } = await open('Gasolinera Demo');

      type('Fecha', '31/13/2026');
      await settled(() =>
        expect(text(dialog()?.querySelector('#edit-date-error'))).toContain('dd/mm/aaaa'),
      );
      expect(dialogField('Fecha').getAttribute('aria-invalid')).toBe('true');
      dialogButton('Guardar').click();
      await settled(() => expect(dialog()).not.toBeNull());

      type('Fecha', '01/01/2027');
      await settled(() => expect(dialog()?.querySelector('#edit-date-error')).toBeNull());
      expect(text(dialog())).toContain('Usar la fecha original');
      dialogButton('Guardar').click();

      await settled(() => expect(dialog()).toBeNull());
      await settled(() =>
        expect(
          rows().some(
            (r) => text(r)?.includes('Gasolinera Demo') && text(r)?.includes('01/01/2027'),
          ),
        ).toBe(true),
      );
      const moved = rows().find((r) => text(r)?.includes('01/01/2027'));
      expect(moved?.querySelector('td.date-changed')).not.toBeNull();
    });

    it('no guarda un concepto vacío', async () => {
      const { settled } = await open('Gasolinera Demo');
      const version = TestBed.inject(DbService).dataVersion();

      type('Descripción', '   ');
      await settled(() => expect(text(dialog())).toContain('Escribe un concepto.'));
      dialogButton('Guardar').click();
      await settled(() => expect(dialog()).not.toBeNull());

      dialogButton('Cancelar').click();
      await settled(() => expect(dialog()).toBeNull());
      expect(TestBed.inject(DbService).dataVersion()).toBe(version);
    });

    it('en móvil cada tarjeta tiene su botón de editar', async () => {
      const { button, settled } = await open('Gasolinera Demo', true);

      expect(button.getAttribute('aria-label')).toMatch(/^Editar movimiento: Gasolinera Demo, /);
      dialogButton('Cancelar').click();
      await settled(() => expect(dialog()).toBeNull());
    });
  });

  describe('añadir y borrar a mano', () => {
    const dialogs = () => [...document.querySelectorAll('mat-dialog-container')];
    const top = () => dialogs().at(-1);
    const button = (name: string) => {
      const found = [...(top()?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find((b) =>
        text(b)?.endsWith(name),
      );
      if (!found) throw new Error(`Sin botón ${name}`);
      return found;
    };
    const field = (label: string) => {
      const control = [...(top()?.querySelectorAll('mat-form-field') ?? [])]
        .find((f) => text(f.querySelector('mat-label')) === label)
        ?.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
          'input, select, textarea',
        );
      if (!control) throw new Error(`Sin campo ${label}`);
      return control;
    };
    const type = (label: string, value: string) => {
      const control = field(label);
      control.value = value;
      control.dispatchEvent(new Event('input', { bubbles: true }));
      control.dispatchEvent(new Event('change', { bubbles: true }));
    };

    async function openPage(compact = false) {
      const page = await setup(true, compact);
      const settled = async (assertion: () => void) => {
        await vi.waitFor(
          async () => {
            await page.fixture.whenStable();
            assertion();
          },
          { timeout: 5000 },
        );
      };
      const stored = async (description: string) =>
        (await TestBed.inject(DbService).allTransactions(1)).filter(
          (tx) => tx.description === description,
        );
      const add = async () => {
        page.element.querySelector<HTMLButtonElement>('button.add')?.click();
        await settled(() => expect(text(top()?.querySelector('h2'))).toBe('Nuevo movimiento'));
      };
      const edit = async (description: string) => {
        await settled(() =>
          expect(page.rows().some((r) => text(r)?.includes(description))).toBe(true),
        );
        page
          .rows()
          .find((r) => text(r)?.includes(description))
          ?.querySelector<HTMLButtonElement>('button.edit')
          ?.click();
        await settled(() => expect(text(top()?.querySelector('h2'))).toBe('Editar movimiento'));
      };
      return { ...page, settled, stored, add, edit };
    }

    it('añade un gasto con la categoría que se propone y lo marca como hecho a mano', async () => {
      const { rows, settled, stored, add } = await openPage();
      await add();
      expect(text(top())).toContain('Se añade a Cuenta principal');

      type('Importe', '45');
      type('Concepto', 'Gasolinera Demo');
      await settled(() => expect((field('Categoría') as HTMLSelectElement).value).not.toBe(''));
      expect(text(top())).toMatch(/Propuesta por una regla|Sugerida por movimientos parecidos/);
      type('Fecha', '27/12/2026');
      type('Concepto', 'Gasolinera Demo del pueblo');
      await settled(() => expect((field('Categoría') as HTMLSelectElement).value).not.toBe(''));
      button('Guardar').click();
      await settled(() => expect(dialogs()).toHaveLength(0));

      const [saved] = await stored('Gasolinera Demo del pueblo');
      expect(saved).toMatchObject({ manual: true, amountCents: -4500, opDate: '2026-12-27' });
      await settled(() => {
        const row = rows().find((r) => text(r)?.includes('Gasolinera Demo del pueblo'));
        expect(text(row?.querySelector('td.description .badge'))).toBe('A mano');
      });
      expect(rows().filter((r) => text(r)?.includes('A mano'))).toHaveLength(1);
    });

    it('la categoría que elige el usuario no la cambia ninguna propuesta', async () => {
      const { settled, stored, add } = await openPage();
      await add();
      const category = field('Categoría') as HTMLSelectElement;
      const leisure = [...category.options].find((o) => text(o) === 'Variables › Ocio');
      type('Importe', '10');
      type('Categoría', leisure?.value ?? '');
      type('Concepto', 'Gasolinera Demo');
      type('Observaciones (opcional)', 'Peaje');
      await new Promise((resolve) => setTimeout(resolve, 400));
      expect(category.value).toBe(leisure?.value);
      button('Guardar').click();
      await settled(() => expect(dialogs()).toHaveLength(0));
      expect((await stored('Gasolinera Demo')).find((tx) => tx.manual)).toMatchObject({
        subcategoryName: 'Ocio',
        note: 'Peaje',
      });
    });

    it('no guarda sin importe ni concepto y dice qué falta', async () => {
      const { settled, add } = await openPage();
      const version = TestBed.inject(DbService).dataVersion();
      await add();
      expect(top()?.querySelector('.alert')).toBeNull();

      button('Guardar').click();
      await settled(() => {
        expect(text(top())).toContain('Escribe un importe mayor que cero');
        expect(text(top())).toContain('Escribe un concepto.');
      });
      type('Fecha', '31/13/2026');
      await settled(() => expect(text(top())).toContain('dd/mm/aaaa'));
      button('Cancelar').click();
      await settled(() => expect(dialogs()).toHaveLength(0));
      expect(TestBed.inject(DbService).dataVersion()).toBe(version);
    });

    it('«Guardar y añadir otro» sigue abierto, con el mismo tipo y la misma fecha', async () => {
      const { settled, stored, add } = await openPage(true);
      await add();
      [...(top()?.querySelectorAll<HTMLButtonElement>('mat-button-toggle button') ?? [])]
        .find((b) => text(b) === 'Ingreso')
        ?.click();
      type('Fecha', '20/12/2026');
      type('Importe', '30,50');
      type('Concepto', 'Venta de una silla');
      button('Guardar y añadir otro').click();

      await settled(() => expect(text(top())).toContain('Añadido: Venta de una silla'));
      expect(field('Importe').value).toBe('');
      expect(field('Concepto').value).toBe('');
      expect(field('Fecha').value).toBe('20/12/2026');
      expect(top()?.querySelector('.alert')).toBeNull();
      expect(await stored('Venta de una silla')).toMatchObject([
        { amountCents: 3050, opDate: '2026-12-20' },
      ]);

      type('Importe', '5');
      type('Concepto', 'Venta de un libro');
      button('Guardar').click();
      await settled(() => expect(dialogs()).toHaveLength(0));
      expect((await stored('Venta de un libro'))[0]?.amountCents).toBe(500);
    });

    it('en uno a mano se cambian el importe y la fecha', async () => {
      const { settled, stored, add, edit } = await openPage();
      await add();
      type('Importe', '8');
      type('Concepto', 'Mercadillo');
      button('Guardar').click();
      await settled(() => expect(dialogs()).toHaveLength(0));

      await edit('Mercadillo');
      expect(field('Importe').value).toBe('8,00');
      type('Importe', '0');
      await settled(() => expect(text(top())).toContain('Escribe un importe mayor que cero'));
      type('Importe', '9,75');
      type('Fecha', '02/12/2026');
      button('Guardar').click();
      await settled(() => expect(dialogs()).toHaveLength(0));
      expect(await stored('Mercadillo')).toMatchObject([
        { amountCents: -975, opDate: '2026-12-02', dateChanged: false },
      ]);
    });

    it('borra un movimiento tras confirmar; cancelar vuelve a la edición', async () => {
      const { element, settled, stored, edit } = await openPage();
      const before = (await stored('Gasolinera Demo')).length;
      await edit('Gasolinera Demo');
      button('Borrar').click();
      await settled(() =>
        expect(text(top()?.querySelector('h2'))).toBe('¿Borrar este movimiento?'),
      );
      expect(text(top())).toContain('«Gasolinera Demo»');
      expect(text(top())).toContain('Si vuelves a importarlo, aparecerá otra vez como nuevo.');
      button('Cancelar').click();
      await settled(() => expect(dialogs()).toHaveLength(1));
      expect(await stored('Gasolinera Demo')).toHaveLength(before);

      button('Borrar').click();
      await settled(() => expect(dialogs()).toHaveLength(2));
      button('Borrar movimiento').click();
      await settled(() => expect(dialogs()).toHaveLength(0));
      expect(await stored('Gasolinera Demo')).toHaveLength(before - 1);
      await settled(() => expect(document.activeElement).toBe(element.querySelector('button.add')));
    });

    it('sin ninguna cuenta no se puede añadir', async () => {
      const { element } = await setup(false);
      expect(element.querySelector('button.add')).toBeNull();
    });
  });

  describe('dividir en submovimientos', () => {
    const dialog = () => document.querySelector('mat-dialog-container');
    /** Las filas de los submovimientos del diálogo (sin la del resto). */
    const items = () => [...(dialog()?.querySelectorAll('li.item:not(.rest)') ?? [])];
    /** Un campo de un submovimiento del diálogo por su nombre accesible. */
    const itemField = (index: number, label: string) => {
      const control = items()[index]?.querySelector<HTMLInputElement | HTMLSelectElement>(
        `[aria-label="${label}"]`,
      );
      if (!control) throw new Error(`Sin campo ${label} en el submovimiento ${index + 1}`);
      return control;
    };
    const type = (index: number, label: string, value: string) => {
      const control = itemField(index, label);
      if (control instanceof HTMLSelectElement) {
        const option = [...control.options].find((o) => text(o) === value);
        if (!option) throw new Error(`Sin opción ${value} en ${label}`);
        control.value = option.value;
      } else {
        control.value = value;
      }
      control.dispatchEvent(new Event('input', { bubbles: true }));
      control.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const dialogButton = (name: string) => {
      const found = [...(dialog()?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find(
        (b) => text(b) === name,
      );
      if (!found) throw new Error(`Sin botón ${name}`);
      return found;
    };
    const progress = () => text(dialog()?.querySelector('.progress-text'));
    const rest = () => text(dialog()?.querySelector('li.rest'));

    async function open(description: string, compact = false) {
      const page = await setup(true, compact);
      const settled = async (assertion: () => void) => {
        await vi.waitFor(
          async () => {
            await page.fixture.whenStable();
            assertion();
          },
          { timeout: 5000 },
        );
      };
      const container = compact ? '.card' : 'tbody tr:not(.split-row):not(.refund-row)';
      const button = [...page.element.querySelectorAll(container)]
        .find((r) => text(r)?.includes(description))
        ?.querySelector<HTMLButtonElement>('button.split');
      if (!button) throw new Error(`Sin botón de dividir para ${description}`);
      button.click();
      await settled(() => expect(dialog()).not.toBeNull());
      return { ...page, button, settled };
    }

    it('enseña los submovimientos debajo de su movimiento', async () => {
      const { rows, splitRows } = await setup(true);

      const bazaar = rows().find((r) => text(r)?.includes('Bazar Demo - Organizadores'));
      const parts = splitRows().map((r) => [...r.querySelectorAll('td')].map(text));
      expect(parts.map((cells) => [cells[2], cells[3]])).toEqual([
        ['Submovimiento: ORGANIZADORES', 'Variables › Hogar'],
        ['Submovimiento: PAPEL DE REGALO', 'Variables › Regalos'],
      ]);
      expect(parts[0]?.[4]).toMatch(/^-8,80\s€$/);
      expect(parts[1]?.[4]).toMatch(/^-3,00\s€$/);
      // Van justo debajo de su movimiento.
      expect(bazaar?.nextElementSibling).toBe(splitRows()[0]);
    });

    it('un submovimiento que devuelve un gasto lleva «Devuelve» con el gasto (ADR-0019)', async () => {
      let refunded = '';
      const { splitRows } = await setup(true, false, async (db) => {
        const all = await db.allTransactions(1);
        const income = all.find((t) => t.description.startsWith('Transferencia recibida'));
        const expense = all.find((t) => t.description.startsWith('Pizzería Demo'));
        if (!income || !expense) throw new Error('Faltan movimientos de la demo');
        await db.saveSplits({
          transactionId: income.id,
          splits: [{ id: null, description: 'Pizza', categoryId: null, amountCents: 1709 }],
        });
        const options = await db.expenseRefundOptions(expense.id);
        const part = options.candidates.find((c) => c.id === income.id && c.splitId !== null);
        if (!part) throw new Error('Sin el submovimiento entre las devoluciones posibles');
        await db.saveRefunds({
          expenseId: expense.id,
          links: [
            { reimbursementTxId: income.id, reimbursementSplitId: part.splitId, amountCents: 1709 },
          ],
        });
        refunded = expense.description;
      });

      const pizza = splitRows().find((r) => text(r)?.includes('PIZZA'));
      expect(text(pizza?.querySelector('.badge'))).toBe('Devuelve');
      expect(text(pizza)).toContain(`Devuelve ${refunded}`);
    });

    it('un movimiento vinculado sin submovimientos no se puede dividir', async () => {
      const { rows } = await setup(true);
      const button = (r: Element) => r.querySelector<HTMLButtonElement>('button.split');
      expect(rows().every((r) => button(r))).toBe(true);
      const linked = rows().filter((r) => r.querySelector('button.linked'));
      expect(linked.length).toBeGreaterThan(0);
      for (const row of linked) {
        if (row.nextElementSibling?.matches('.split-row')) continue;
        expect(button(row)?.getAttribute('aria-disabled')).toBe('true');
        expect(button(row)?.getAttribute('aria-label')).toMatch(
          /^No se puede dividir un movimiento vinculado: /,
        );
      }
      expect(
        rows().some(
          (r) => !r.querySelector('button.linked') && !button(r)?.hasAttribute('aria-disabled'),
        ),
      ).toBe(true);
    });

    it('divide un movimiento en varios submovimientos y lo que sobra se queda en él', async () => {
      const { button, rows, splitRows, settled } = await open('Gasolinera Demo');
      expect(button.getAttribute('aria-label')).toMatch(
        /^Dividir en submovimientos: Gasolinera Demo, \d\d\/\d\d\/2026$/,
      );
      expect(text(dialog()?.querySelector('h2'))).toBe('Dividir en submovimientos');
      // El movimiento, sin signo y con lo que es: un gasto de 55 €.
      expect(text(dialog()?.querySelector('.movement-amount'))).toMatch(/^Gasto 55,00\s€$/);
      expect(text(dialog()?.querySelector('.empty'))).toContain('Lo que no repartas se queda');
      expect(progress()).toMatch(/^Repartido 0,00\s€ de 55,00\s€ Sin dividir 55,00\s€$/);

      dialogButton('Añadir submovimiento').click();
      // El nuevo propone lo que queda sin dividir y su concepto recibe el foco.
      await settled(() => expect(items()).toHaveLength(1));
      await settled(() => expect(document.activeElement).toBe(itemField(0, 'Concepto')));
      expect((itemField(0, 'Importe') as HTMLInputElement).value).toBe('55,00');
      expect(text(items()[0]?.querySelector('legend'))).toBe('Submovimiento 1');

      // Sin concepto no se guarda.
      dialogButton('Guardar').click();
      await settled(() => expect(text(dialog())).toContain('Escribe un concepto.'));
      expect(itemField(0, 'Concepto').getAttribute('aria-invalid')).toBe('true');

      type(0, 'Concepto', 'gasolina coche');
      type(0, 'Importe', '30');
      await settled(() =>
        expect(rest()).toMatch(/^Resto sin dividir Se queda en Transporte › Gasolina 25,00\s€$/),
      );
      expect(progress()).toMatch(/Repartido 30,00\s€ de 55,00\s€ Sin dividir 25,00\s€/);

      dialogButton('Añadir submovimiento').click();
      await settled(() => expect(items()).toHaveLength(2));
      type(1, 'Concepto', 'Lavado');
      type(1, 'Subcategoría', 'Transporte › Coche');
      type(1, 'Importe', '30');
      await settled(() => expect(progress()).toMatch(/Sobran 5,00\s€$/));
      expect(rest()).toMatch(/^Los submovimientos suman más que el movimiento Sobran 5,00\s€$/);
      dialogButton('Guardar').click();
      await settled(() => expect(dialog()).not.toBeNull());

      type(1, 'Importe', '20,50');
      dialogButton('Guardar').click();
      await settled(() => expect(dialog()).toBeNull());

      await settled(() => expect(splitRows().length).toBe(4));
      const gas = rows().find((r) => text(r)?.includes('Gasolinera Demo'));
      expect(text(gas?.nextElementSibling)).toContain('GASOLINA COCHE');
      const saved = (await TestBed.inject(DbService).allTransactions(1)).find((tx) =>
        tx.splits.some((s) => s.description === 'LAVADO'),
      );
      expect(saved?.splits.map((s) => [s.description, s.amountCents, s.subcategoryName])).toEqual([
        ['GASOLINA COCHE', -3000, 'Gasolina'],
        ['LAVADO', -2050, 'Coche'],
      ]);
    });

    it('abre los submovimientos guardados y deja quitarlos', async () => {
      const { button, splitRows, settled } = await open('Bazar Demo - Organizadores');
      expect(button.getAttribute('aria-label')).toMatch(/^Editar submovimientos: Bazar Demo/);

      expect(items()).toHaveLength(2);
      expect((itemField(0, 'Concepto') as HTMLInputElement).value).toBe('ORGANIZADORES');
      expect((itemField(0, 'Importe') as HTMLInputElement).value).toBe('8,80');
      expect(text(items()[0]?.querySelector('.note'))).toContain('Compartido');
      expect(progress()).toMatch(/Todo repartido$/);

      items()[0]?.querySelector<HTMLButtonElement>('button.remove')?.click();
      await settled(() => expect(items()).toHaveLength(1));
      // El foco pasa al que ocupa su sitio.
      await settled(() => expect(document.activeElement).toBe(itemField(0, 'Concepto')));
      expect((itemField(0, 'Concepto') as HTMLInputElement).value).toBe('PAPEL DE REGALO');
      expect(rest()).toMatch(/Se queda en Variables › Hogar 8,80\s€$/);
      dialogButton('Guardar').click();

      await settled(() => expect(dialog()).toBeNull());
      await settled(() => expect(splitRows().length).toBe(1));
    });

    it('en móvil la tarjeta enseña sus submovimientos y tiene su botón', async () => {
      const { button, element, settled } = await open('Bazar Demo - Organizadores', true);
      expect(button.getAttribute('aria-label')).toMatch(/^Editar submovimientos: Bazar Demo/);
      dialogButton('Cancelar').click();
      await settled(() => expect(dialog()).toBeNull());

      const card = [...element.querySelectorAll('.card')].find((c) =>
        text(c)?.includes('Bazar Demo - Organizadores'),
      );
      const lines = [...(card?.querySelectorAll('.splits li') ?? [])].map(text);
      expect(lines[0]).toMatch(
        /^Submovimiento: ORGANIZADORES -8,80\s€ Variables › Hogar Compartido$/,
      );
      expect(lines[1]).toMatch(/^Submovimiento: PAPEL DE REGALO -3,00\s€ Variables › Regalos$/);
    });
  });

  describe('devoluciones de un gasto', () => {
    const dialog = () => document.querySelector('mat-dialog-container');
    const linked = () => [...(dialog()?.querySelectorAll('li.item:not(.rest)') ?? [])];
    const candidates = () => [...(dialog()?.querySelectorAll('li.candidate') ?? [])];
    const progress = () => text(dialog()?.querySelector('.progress-text'));
    const dialogButton = (name: string) => {
      const found = [...(dialog()?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find(
        (b) => text(b) === name,
      );
      if (!found) throw new Error(`Sin botón ${name}`);
      return found;
    };
    const linkButton = (description: string) => {
      const found = candidates()
        .find((c) => text(c)?.includes(description))
        ?.querySelector<HTMLButtonElement>('button');
      if (!found) throw new Error(`Sin candidato ${description}`);
      return found;
    };

    async function open(description: string) {
      const page = await setup(true);
      const settled = async (assertion: () => void) => {
        await vi.waitFor(
          async () => {
            await page.fixture.whenStable();
            assertion();
          },
          { timeout: 5000 },
        );
      };
      const button = page
        .rows()
        .find((r) => text(r)?.includes(description))
        ?.querySelector<HTMLButtonElement>('button.refund');
      if (!button) throw new Error(`Sin botón de devoluciones para ${description}`);
      button.click();
      await settled(() => expect(dialog()).not.toBeNull());
      await settled(() => expect(candidates().length).toBeGreaterThan(0));
      return { ...page, button, settled };
    }

    it('enseña cada devolución justo debajo de su gasto, en positivo', async () => {
      const { rows, refundRows } = await setup(true);
      const curtains = rows().find((r) => text(r)?.includes('Tienda de muebles Demo - Cortinas'));
      const refund = curtains?.nextElementSibling;
      expect(refundRows()).toContain(refund);
      const cells = [...(refund?.querySelectorAll('td') ?? [])].map(text);
      expect(cells[0]).toBe('28/09/2026');
      expect(cells[2]).toBe('Devolución: Bizum recibido - Alex - Cortinas');
      expect(cells[4]).toMatch(/^65,47\s€$/);
    });

    it('solo los gastos ofrecen vincular devoluciones', async () => {
      const { rows } = await setup(true);
      const button = (description: string) =>
        rows()
          .find((r) => text(r)?.includes(description))
          ?.querySelector('button.refund');
      expect(button('Pizzería Demo')?.getAttribute('aria-label')).toMatch(
        /^Vincular devoluciones: Pizzería Demo, /,
      );
      expect(button('Tienda de muebles Demo - Cortinas')?.getAttribute('aria-label')).toMatch(
        /^Editar devoluciones: /,
      );
      expect(button('Bizum recibido - Familia - Regalo')).toBeNull();
    });

    it('vincula un ingreso por su importe, sin poder cambiarlo, y lo guarda', async () => {
      const { rows, refundRows, settled } = await open('Pizzería Demo');

      expect(text(dialog()?.querySelector('h2'))).toBe('Devoluciones del gasto');
      expect(text(dialog()?.querySelector('.empty'))).toContain('amigos de una cena');
      expect(progress()).toMatch(/^Devuelto 0,00\s€ de 32,40\s€ Te cuesta 32,40\s€$/);
      // Solo se ofrecen ingresos que caben en el gasto: no la nómina ni el Bizum de 180 €.
      const offered = () => candidates().map((c) => text(c.querySelector('.income-description')));
      expect(offered()).toContain('Transferencia recibida - Concepto pendiente');
      expect(offered()).toContain('Devolución Tienda de ropa Demo');
      expect(offered()).not.toContain('Bizum recibido - Familia - Regalo');
      expect(offered()).not.toContain('Nómina - Empresa Demo S.L.');

      linkButton('Transferencia recibida').click();
      await settled(() => expect(linked()).toHaveLength(1));
      // El importe es el del ingreso, como texto: no hay campo para cambiarlo.
      expect(linked()[0]?.querySelector('input')).toBeNull();
      expect(text(linked()[0]?.querySelector('.linked-amount'))).toMatch(/^25,00\s€$/);
      await settled(() =>
        expect(document.activeElement).toBe(linked()[0]?.querySelector('button.remove')),
      );
      expect(progress()).toMatch(/Devuelto 25,00\s€ de 32,40\s€ Te cuesta 7,40\s€/);
      // Lo que queda (7,40 €) ya no da para los 18 € de la devolución de la tienda de ropa.
      expect(offered()).not.toContain('Devolución Tienda de ropa Demo');
      expect(text(dialog()?.querySelector('.candidate-list'))).toContain(
        'Ningún ingreso cabe en lo que falta por devolver',
      );

      dialogButton('Guardar').click();
      await settled(() => expect(dialog()).toBeNull());

      await settled(() =>
        expect(
          text(rows().find((r) => text(r)?.includes('Pizzería Demo'))?.nextElementSibling),
        ).toContain('Transferencia recibida'),
      );
      expect(refundRows().length).toBeGreaterThan(0);
      const saved = (await TestBed.inject(DbService).allTransactions(1)).find(
        (tx) => tx.description === 'Pizzería Demo',
      );
      expect(saved?.refunds.map((r) => r.amountCents)).toEqual([2500]);
    });

    it('deja quitar lo vinculado y vuelve a ofrecerlo', async () => {
      const { settled } = await open('Pizzería Demo');

      linkButton('Devolución Tienda de ropa Demo').click();
      await settled(() => expect(linked()).toHaveLength(1));
      expect(progress()).toMatch(/Te cuesta 14,40\s€$/);

      linked()[0]?.querySelector<HTMLButtonElement>('button.remove')?.click();
      await settled(() => expect(linked()).toHaveLength(0));
      await settled(() =>
        expect(document.activeElement).toBe(dialog()?.querySelector('#refund-search')),
      );
      expect(candidates().some((c) => text(c)?.includes('Devolución Tienda de ropa Demo'))).toBe(
        true,
      );
    });

    it('busca entre los ingresos que se pueden vincular', async () => {
      const { settled } = await open('Pizzería Demo');
      const search = dialog()?.querySelector<HTMLInputElement>('#refund-search');
      if (!search) throw new Error('Sin buscador');
      search.value = 'ropa';
      search.dispatchEvent(new Event('input'));
      await settled(() =>
        expect(candidates().map((c) => text(c.querySelector('.income-description')))).toEqual([
          'Devolución Tienda de ropa Demo',
        ]),
      );
    });
  });

  describe('movimientos vinculados', () => {
    const CURTAINS = 'Tienda de muebles Demo - Cortinas';
    const BIZUM = 'Bizum recibido - Alex - Cortinas';
    const linkButton = (row: Element | undefined) =>
      row?.querySelector<HTMLButtonElement>('button.linked') ?? null;
    const notice = (element: HTMLElement) => text(element.querySelector('.origin'));

    it('un movimiento vinculado tiene un botón que dice con cuáles', async () => {
      const { rows } = await setup(true);
      const bizum = rows().find((r) => text(r)?.includes(BIZUM));
      expect(linkButton(bizum)?.getAttribute('aria-label')).toMatch(
        new RegExp(`^Ver vinculados con ${BIZUM}: Devuelve: ${CURTAINS}, 28/09/2026, 65,47\\s€$`),
      );
      expect(linkButton(bizum)?.title).toMatch(/^Devuelve: Tienda de muebles Demo - Cortinas, /);
      expect(linkButton(rows().find((r) => text(r)?.includes('Pizzería Demo')))).toBeNull();
    });

    it('al pulsarlo enseña solo el movimiento y los vinculados, hasta que se quita', async () => {
      const { element, fixture, rows, caption } = await setup(true);
      const total = rows().length;

      linkButton(rows().find((r) => text(r)?.includes(BIZUM)))?.click();
      await fixture.whenStable();

      expect(column(rows(), 2).sort()).toEqual([BIZUM, CURTAINS]);
      expect(notice(element)).toContain(`Vinculados con: ${BIZUM} (28/09/2026)`);
      expect(caption()).toBe(`Movimientos (2 de ${total})`);

      element.querySelector<HTMLButtonElement>('.origin button')?.click();
      await fixture.whenStable();

      expect(element.querySelector('.origin')).toBeNull();
      expect(rows().length).toBe(total);
      // El foco vuelve al botón del movimiento del que se partió.
      expect(document.activeElement).toBe(linkButton(rows().find((r) => text(r)?.includes(BIZUM))));
    });

    it('un traspaso enlaza con su otra pata, que está en otra cuenta y no se lista', async () => {
      const { fixture, rows, column: columnOf } = await setup(true);
      const leg = rows().find((r) => /^Traspaso con: /.test(linkButton(r)?.title ?? ''));
      expect(leg).toBeDefined();
      expect(linkButton(leg)?.title).toContain('Hucha');

      linkButton(leg)?.click();
      await fixture.whenStable();

      // Solo se ven los movimientos de la cuenta elegida (ADR-0035).
      expect(rows().map((r) => linkButton(r)?.title.startsWith('Traspaso con: '))).toEqual([true]);
      expect(columnOf(1)).toEqual(['Cuenta principal']);
    });

    it('buscar o filtrar vuelve a la lista de siempre', async () => {
      const { element, fixture, rows, search } = await setup(true);
      linkButton(rows().find((r) => text(r)?.includes(BIZUM)))?.click();
      await fixture.whenStable();

      await search('Pizzería');

      expect(element.querySelector('.origin')).toBeNull();
      expect(column(rows(), 2).every((d) => d?.includes('Pizzería'))).toBe(true);
    });

    it('en móvil la tarjeta tiene el mismo botón', async () => {
      const { element, fixture } = await setup(true, true);
      const card = [...element.querySelectorAll('app-transaction-cards li.card')].find((c) =>
        text(c.querySelector('.description'))?.includes(CURTAINS),
      );
      linkButton(card)?.click();
      await fixture.whenStable();

      expect(
        [...element.querySelectorAll('app-transaction-cards li.card .description')].map(text),
      ).toEqual(expect.arrayContaining([BIZUM, CURTAINS]));
      expect(element.querySelectorAll('app-transaction-cards li.card')).toHaveLength(2);
    });

    const column = (rows: Element[], index: number) =>
      rows.map((r) => text(r.querySelectorAll('td')[index]));
  });
});
