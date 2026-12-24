import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AccountSelection } from '@services/accounts/account-selection';
import { DB_WORKER_FACTORY, DbService } from '@services/db/db-service';
import { IMPORT_WORKER_FACTORY } from '@services/import/statement-reader';
import type { NewTransaction } from '@domain/transactions/new-transaction';
import { inProcessDbWorker } from '../../../testing/in-process-db-worker';
import { inProcessImportWorker, sabadellFile } from '../../../testing/in-process-import-worker';
import { ledgerBookFile } from '../../../testing/ledger-book';
import { sabadellSheet } from '../../../testing/sabadell-sheet';
import { ImportPage } from './import-page';

describe('ImportPage', () => {
  /**
   * Con `account`, la BD del usuario ya abierta y con una cuenta del Sabadell, la que se elige
   * para importar (ADR-0035). Sin ella, nada abierto.
   */
  async function setup({ account = true } = {}) {
    sessionStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: DB_WORKER_FACTORY, useValue: inProcessDbWorker },
        { provide: IMPORT_WORKER_FACTORY, useValue: inProcessImportWorker },
      ],
    });
    const db = TestBed.inject(DbService);
    let accountId = 0;
    if (account) {
      await db.openLocal();
      accountId = await db.createAccount({ name: 'Cuenta nómina', institution: 'Banc Sabadell' });
    }
    const fixture = TestBed.createComponent(ImportPage);
    const element = fixture.nativeElement as HTMLElement;
    await vi.waitFor(
      async () => {
        await fixture.whenStable();
        if (account) expect(element.querySelector('#import-account')).not.toBeNull();
      },
      { timeout: 5000 },
    );

    const settled = async (assertion: () => void) => {
      await vi.waitFor(
        async () => {
          await fixture.whenStable();
          assertion();
        },
        { timeout: 5000 },
      );
    };
    const choose = async (file: File) => {
      const input = element.querySelector<HTMLInputElement>('input[type="file"]');
      if (!input) throw new Error('Sin selector de fichero');
      Object.defineProperty(input, 'files', { value: [file], configurable: true });
      input.dispatchEvent(new Event('change'));
      await settled(() => expect(element.querySelector('mat-progress-bar')).toBeNull());
    };
    const rows = () => [...element.querySelectorAll('tbody tr')];
    const row = (concept: string) => {
      const found = rows().find((r) => r.querySelector(`[aria-label="Concepto: ${concept}"]`));
      if (!found) throw new Error(`Sin fila para ${concept}`);
      return found;
    };
    const field = (concept: string, label: string) => {
      const control = row(concept).querySelector<HTMLInputElement | HTMLSelectElement>(
        `[aria-label="${label}: ${concept}"]`,
      );
      if (!control) throw new Error(`Sin campo ${label}`);
      return control;
    };
    const type = async (concept: string, label: string, value: string) => {
      const control = field(concept, label);
      control.value = value;
      control.dispatchEvent(new Event(control instanceof HTMLSelectElement ? 'change' : 'input'));
      await fixture.whenStable();
    };
    const button = (name: string) =>
      [...element.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
        text(b)?.startsWith(name),
      );
    const summary = () =>
      Object.fromEntries(
        [...element.querySelectorAll('.summary div')].map((div) => [
          text(div.querySelector('dt')),
          Number(text(div.querySelector('dd'))),
        ]),
      );
    return {
      db,
      accountId,
      fixture,
      element,
      settled,
      choose,
      rows,
      row,
      field,
      type,
      button,
      summary,
    };
  }

  const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim();

  const manual = (
    accountId: number,
    date: string,
    amountCents: number,
    description: string,
  ): NewTransaction => ({
    accountId,
    date,
    amountCents,
    description,
    categoryId: null,
    categorySource: 'ninguna',
    ruleId: null,
    note: null,
  });

  const LUZ = 'ADEUDO RECIBO LUZ DEMO';
  const NOMINA = 'NOMINA DE EMPRESA DEMO SL';

  it('pide un fichero y avisa de que nada se guarda hasta confirmar', async () => {
    const { element, db } = await setup({ account: false });

    expect(text(element)).toContain('hasta que pulses «Guardar» no se guarda nada');
    expect(text(element)).toContain('Bancos admitidos: Banc Sabadell');
    expect(element.querySelector('input[type="file"]')?.getAttribute('accept')).toBe(
      '.xls,.xlsx,.csv',
    );
    expect(element.querySelector('table')).toBeNull();
    expect(db.status()).toBe('cerrada');
  });

  it('sin ninguna cuenta, en vez del fichero, los primeros pasos llevan a crearla', async () => {
    const { element, db, fixture, button } = await setup({ account: false });
    await db.openLocal();
    await vi.waitFor(
      async () => {
        await fixture.whenStable();
        expect(element.querySelector('app-getting-started')).not.toBeNull();
      },
      { timeout: 5000 },
    );

    expect(text(element.querySelector('app-getting-started h3'))).toBe(
      'Crea tu primera cuenta para importar sus extractos',
    );
    expect(button('Elegir fichero')).toBeUndefined();
    expect(element.querySelector('input[type="file"]')).toBeNull();
    const cta = element.querySelector('app-getting-started a');
    expect(cta?.getAttribute('href')).toBe('/configuracion/cuentas');
    expect(text(cta)).toBe('Crear mi primera cuenta');
  });

  it('se elige la cuenta de destino antes del fichero, la misma que la del menú', async () => {
    const { element, db, fixture, settled } = await setup();
    const other = await db.createAccount({ name: 'Ahorro', institution: 'BBVA' });
    const picker = () => element.querySelector<HTMLSelectElement>('#import-account');
    await settled(() => expect(picker()?.options).toHaveLength(2));

    expect(text(element.querySelector('label[for="import-account"]'))).toBe('Cuenta de destino');
    expect([...(picker()?.options ?? [])].map(text)).toEqual([
      'Ahorro (BBVA)',
      'Cuenta nómina (Banc Sabadell)',
    ]);
    expect(picker()?.getAttribute('aria-describedby')).toBe('import-account-hint');

    const select = picker();
    if (!select) throw new Error('Sin selector de cuenta');
    select.value = String(other);
    select.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    expect(TestBed.inject(AccountSelection).accountId()).toBe(other);
  });

  it('avisa si el extracto es de otro banco que la cuenta elegida', async () => {
    const { element, db, choose, settled } = await setup();
    const other = await db.createAccount({ name: 'Ahorro', institution: 'BBVA' });
    TestBed.inject(AccountSelection).select(other);
    await settled(() =>
      expect(element.querySelector<HTMLSelectElement>('#import-account')?.value).toBe(
        String(other),
      ),
    );

    await choose(sabadellFile());

    expect(text(element)).toContain('Cuenta: Ahorro — Banco del extracto: Banc Sabadell ·4321');
    expect(text(element)).toContain('El extracto es de otro banco que la cuenta elegida.');
  });

  it('en la demo no deja importar', async () => {
    const { element, db, fixture } = await setup({ account: false });
    await db.openDemo();
    await fixture.whenStable();

    expect(text(element)).toContain('En el modo demo no se pueden importar extractos');
    expect(element.querySelector('input[type="file"]')).toBeNull();
  });

  it('detecta el mes y muestra los movimientos sin haber guardado nada', async () => {
    const { element, db, accountId, choose, rows, field, summary } = await setup();

    await choose(sabadellFile());

    expect(text(element.querySelector('h3'))).toBe('Extracto de enero de 2026');
    expect(text(element)).toContain(
      'Cuenta: Cuenta nómina — Banco del extracto: Banc Sabadell ·4321 — Fichero: enero.xls',
    );
    expect(text(element)).not.toContain('El extracto es de otro banco');
    expect(summary()).toEqual({
      Movimientos: 8,
      'Se guardarán': 8,
      'Ya guardados': 0,
      Descartados: 0,
      'Por corregir': 0,
    });
    expect(rows()).toHaveLength(8);
    expect(text(rows()[1]?.querySelector('td.date'))).toBe('30/01/2026');
    expect(field(LUZ, 'Concepto').value).toBe(LUZ);
    expect(field(LUZ, 'Importe').value).toBe('-69,09');
    expect(rows().every((r) => text(r.querySelector('.badge')) === 'Nuevo')).toBe(true);

    expect(db.mode()).toBe('local');
    expect(await db.periods(accountId)).toEqual([]);
    expect([...field(LUZ, 'Categoría').querySelectorAll('option')].map(text).slice(0, 3)).toEqual([
      'Sin categoría',
      'Ingresos › Nómina',
      'Ingresos › Ingresos extra',
    ]);
  });

  it('guarda lo revisado: conceptos, importes, categoría, observaciones y descartes', async () => {
    const { element, db, accountId, choose, type, field, row, button, summary, settled } =
      await setup();
    await choose(sabadellFile());

    await type(LUZ, 'Concepto', 'Luz de enero');
    await type(LUZ, 'Importe', '-70');
    await type(LUZ, 'Observaciones', 'Revisar la tarifa');
    const salary = [...field(NOMINA, 'Categoría').querySelectorAll('option')].find(
      (option) => text(option) === 'Ingresos › Nómina',
    );
    await type(NOMINA, 'Categoría', salary?.value ?? '');
    field('ABONO PROMOCIÓN', 'Guardar').click();
    await settled(() => expect(summary()['Descartados']).toBe(1));

    expect(text(row(LUZ).querySelector('.badge'))).toBe('Editado');
    expect(text(row(LUZ).querySelector('.original'))).toBe(`Banco: ${LUZ}`);
    expect(text(row('ABONO PROMOCIÓN').querySelector('.badge'))).toBe('Descartado');
    expect(field('ABONO PROMOCIÓN', 'Concepto').disabled).toBe(true);
    expect(text(button('Guardar'))).toContain('(7)');

    button('Guardar')?.click();
    await settled(() => expect(text(element)).toContain('Movimientos guardados: 7.'));

    expect(text(element)).toContain('Cuenta: Cuenta nómina.');
    const link = element.querySelector<HTMLAnchorElement>('a[href^="/movimientos"]');
    expect(link?.getAttribute('href')).toBe('/movimientos?mes=2026-01');

    const saved = await db.transactions('2026-01', accountId);
    expect(saved).toHaveLength(7);
    expect(saved.find((tx) => tx.description === 'Luz de enero')).toMatchObject({
      amountCents: -7000,
      note: 'Revisar la tarifa',
      accountName: 'Cuenta nómina',
    });
    expect(saved.find((tx) => tx.description === NOMINA)).toMatchObject({
      categoryName: 'Ingresos',
      subcategoryName: 'Nómina',
    });
    expect(saved.some((tx) => tx.description === 'ABONO PROMOCIÓN')).toBe(false);
  });

  it('propone la categoría por las reglas y por los movimientos parecidos ya guardados', async () => {
    const { element, db, accountId, choose, type, field, row, button, settled } = await setup();
    const CAFE = 'COMPRA TARJ. 4000XXXXXXXX0001 CAFETERIA DEMO-BARCELONA';
    await db.openLocal();
    const options = await db.categoryOptions();
    const idOf = (label: string) => String(options.find((o) => o.label === label)?.id);
    await db.createRule({
      operator: 'contiene',
      pattern: 'LUZ',
      categoryId: Number(idOf('Suministros › Luz')),
    });

    // Un extracto anterior en el que el usuario clasificó la cafetería a mano.
    await choose(
      sabadellFile(
        sabadellSheet([
          ['20/12/2025', 'COMPRA TARJ. 4000XXXXXXXX0001 CAFETERIA DEMO-SANTS', '20/12/2025', -2],
        ]),
        'diciembre.xls',
      ),
    );
    await type(
      'COMPRA TARJ. 4000XXXXXXXX0001 CAFETERIA DEMO-SANTS',
      'Categoría',
      idOf('Variables › Restaurantes'),
    );
    button('Guardar')?.click();
    await settled(() => expect(text(element)).toContain('Movimientos guardados: 1.'));
    button('Importar otro extracto')?.click();
    await settled(() => expect(element.querySelector('input[type="file"]')).not.toBeNull());

    await choose(sabadellFile());

    expect(field(LUZ, 'Categoría').value).toBe(idOf('Suministros › Luz'));
    expect(text(row(LUZ).querySelector('.suggested'))).toBe('Propuesta por una regla');
    expect(field(CAFE, 'Categoría').value).toBe(idOf('Variables › Restaurantes'));
    expect(text(row(CAFE).querySelector('.suggested'))).toBe('Sugerida por movimientos parecidos');
    expect(field(CAFE, 'Categoría').getAttribute('aria-describedby')).toBe(
      row(CAFE).querySelector('.suggested')?.id,
    );
    expect(field(NOMINA, 'Categoría').value).toBe('');
    expect(row(NOMINA).querySelector('.suggested')).toBeNull();
    expect(text(element)).toContain(
      'Categorías propuestas: 1 por tus reglas · 2 por movimientos parecidos.',
    );

    // Cambiar la propuesta la hace del usuario: deja de marcarse como propuesta.
    await type(LUZ, 'Categoría', idOf('Variables › Hogar'));
    expect(row(LUZ).querySelector('.suggested')).toBeNull();
    expect(field(LUZ, 'Categoría').hasAttribute('aria-describedby')).toBe(false);
    expect(text(element)).toContain('Categorías propuestas: 0 por tus reglas');

    button('Guardar')?.click();
    await settled(() => expect(text(element)).toContain('Movimientos guardados: 8.'));
    const saved = await db.transactions('2026-01', accountId);
    expect(saved.filter((tx) => tx.subcategoryName === 'Restaurantes')).toHaveLength(2);
    expect(saved.find((tx) => tx.description === LUZ)?.subcategoryName).toBe('Hogar');
  });

  it('restaura el concepto y el importe del banco', async () => {
    const { choose, type, field, row, fixture } = await setup();
    await choose(sabadellFile());
    await type(LUZ, 'Concepto', 'Otra cosa');
    await type(LUZ, 'Importe', '-1,00');

    row(LUZ).querySelector<HTMLButtonElement>('button.restore')?.click();
    await fixture.whenStable();

    expect(field(LUZ, 'Concepto').value).toBe(LUZ);
    expect(field(LUZ, 'Importe').value).toBe('-69,09');
    expect(row(LUZ).querySelector('.original')).toBeNull();
  });

  it('no deja guardar mientras haya un dato no válido', async () => {
    const { element, db, accountId, choose, type, field, row, button, summary } = await setup();
    await choose(sabadellFile());

    await type(LUZ, 'Importe', 'sesenta');
    await type(NOMINA, 'Concepto', '  ');

    expect(field(LUZ, 'Importe').getAttribute('aria-invalid')).toBe('true');
    expect(field(LUZ, 'Importe').getAttribute('aria-describedby')).toBe('field-help');
    expect(field(NOMINA, 'Concepto').getAttribute('aria-invalid')).toBe('true');
    expect(text(row(LUZ).querySelector('.badge'))).toBe('Revisar');
    expect(summary()).toMatchObject({ 'Se guardarán': 6, 'Por corregir': 2 });
    expect(text(element.querySelector('#field-help'))).toContain('Corrige los movimientos');
    expect(button('Guardar')?.disabled).toBe(true);

    button('Guardar')?.click();
    expect(await db.periods(accountId)).toEqual([]);

    await type(LUZ, 'Importe', '-60,00');
    await type(NOMINA, 'Concepto', 'Nómina');
    expect(field(LUZ, 'Importe').getAttribute('aria-invalid')).toBe('false');
    expect(button('Guardar')?.disabled).toBe(false);
  });

  it('al reimportar el mismo extracto no hay nada nuevo que guardar', async () => {
    const { element, db, accountId, choose, rows, button, summary, settled, field } = await setup();
    await choose(sabadellFile());
    button('Guardar')?.click();
    await settled(() => expect(text(element)).toContain('Movimientos guardados: 8.'));

    button('Importar otro extracto')?.click();
    await settled(() => expect(element.querySelector('input[type="file"]')).not.toBeNull());
    await choose(sabadellFile());

    expect(summary()).toMatchObject({ 'Se guardarán': 0, 'Ya guardados': 8 });
    expect(rows().every((r) => text(r.querySelector('.badge')) === 'Ya guardado')).toBe(true);
    expect(field(LUZ, 'Guardar').disabled).toBe(true);
    expect(text(element)).toContain('No hay ningún movimiento nuevo que guardar.');
    expect(button('Guardar')?.disabled).toBe(true);
    expect(await db.transactions('2026-01', accountId)).toHaveLength(8);
  });

  it('cancelar descarta la revisión sin guardar nada', async () => {
    const { element, db, accountId, choose, button, fixture } = await setup();
    await choose(sabadellFile());

    button('Cancelar')?.click();
    await fixture.whenStable();

    expect(element.querySelector('table')).toBeNull();
    expect(element.querySelector('input[type="file"]')).not.toBeNull();
    expect(await db.periods(accountId)).toEqual([]);
  });

  it('explica por qué no se puede leer un fichero y deja elegir otro', async () => {
    const { element, choose } = await setup();

    await choose(sabadellFile([['Fecha', 'Texto']], 'otro.xls'));

    expect(text(element.querySelector('[role="alert"]'))).toContain(
      'No se reconoce el formato del fichero',
    );
    expect(element.querySelector('table')).toBeNull();
    expect(element.querySelector('input[type="file"]')).not.toBeNull();
  });

  it('avisa de las filas ilegibles y de los saldos que no cuadran', async () => {
    const { element, choose, summary } = await setup();
    const sheet = [
      ['F. Operativa', 'Concepto', 'Importe', 'Saldo'],
      ['12/01/2026', 'Tercero', -10, 70],
      ['11/01/2026', 'Segundo', -10, 85],
      ['10/01/2026', 'Sin importe', 'n/d', 90],
      ['05/02/2026', 'Primero', -10, 90],
    ];

    await choose(sabadellFile(sheet));

    expect(text(element.querySelector('h3'))).toBe('Extracto del 11/01/2026 al 05/02/2026');
    expect(summary()['Movimientos']).toBe(3);
    expect(text(element)).toContain('no se importarán: fila 4 (importe).');
    expect(text(element)).toContain('Los saldos no cuadran en estas filas del fichero');
  });

  describe('parecidos a lo añadido a mano (ADR-0046)', () => {
    it('avisa en la fila y arriba, sin descartar nada, y deja de avisar al desmarcarla', async () => {
      const { element, db, accountId, choose, row, field, summary, button, settled } =
        await setup();
      await db.createTransaction(manual(accountId, '2026-01-11', -6909, 'Luz de casa'));
      await choose(sabadellFile());

      expect(text(element)).toContain('1 movimiento se parece a uno que añadiste a mano.');
      expect(summary()['Se guardarán']).toBe(8);
      expect(text(row(LUZ).querySelector('.badge'))).toBe('¿Repetido?');
      const include = field(LUZ, 'Guardar') as HTMLInputElement;
      const line = element.querySelector(`#${include.getAttribute('aria-describedby')}`);
      expect(text(line)).toContain('Se parece a uno que añadiste a mano: Luz de casa, 11/01/2026');
      expect(element.querySelectorAll('.similar')).toHaveLength(1);

      include.click();
      await settled(() => expect(text(row(LUZ).querySelector('.badge'))).toBe('Descartado'));
      expect(text(element)).not.toContain('se parece a uno que añadiste a mano.');
      button('Guardar (7)')?.click();
      await settled(() => expect(text(element)).toContain('Movimientos guardados: 7.'));
      const saved = await db.allTransactions(accountId);
      expect(saved.filter((t) => t.amountCents === -6909).map((t) => t.description)).toEqual([
        'Luz de casa',
      ]);
    });

    it('lo añadido a mano en otra cuenta no cuenta', async () => {
      const { element, db, choose, row } = await setup();
      const other = await db.createAccount({ name: 'Ahorro', institution: 'BBVA' });
      await db.createTransaction(manual(other, '2026-01-09', -6909, 'Luz'));

      await choose(sabadellFile());

      expect(text(row(LUZ).querySelector('.badge'))).toBe('Nuevo');
      expect(element.querySelector('.similar')).toBeNull();
    });
  });

  describe('libro de gastos (ADR-0037)', () => {
    const ledgerRows = (element: HTMLElement) => [
      ...element.querySelectorAll('.ledger-table tbody tr'),
    ];
    /** El selector de un bloque, por su etiqueta visible. */
    const blockSelect = (element: HTMLElement, block: string) => {
      const label = [...element.querySelectorAll('.block-name label')].find(
        (l) => text(l) === block,
      );
      const id = label?.getAttribute('for');
      return id ? element.querySelector<HTMLSelectElement>(`#${id}`) : null;
    };
    const selectedText = (select: HTMLSelectElement | null) =>
      select?.selectedOptions[0]?.textContent?.replace(/\s+/g, ' ').trim();
    /** Elige la principal (existente) donde se crean las subcategorías de la sección HIPOTECA. */
    const chooseHousing = (element: HTMLElement) => {
      const createIn = element.querySelector<HTMLSelectElement>('.create-in select');
      const housing = [...(createIn?.options ?? [])].find((o) => o.text.includes('Hipoteca y'));
      if (!createIn || !housing) throw new Error('Sin «Hipoteca y vivienda»');
      createIn.value = housing.value;
      createIn.dispatchEvent(new Event('change'));
      return Number(housing.value);
    };

    it('primero las categorías: empareja, avisa de lo que se crea y crea subcategorías en catalán', async () => {
      const { element, settled, choose, button, db } = await setup();
      expect(text(element)).toContain('libro de gastos en Excel');

      await choose(ledgerBookFile());

      expect(text(element)).toContain('Paso 1 de 2 · Categorías');
      expect(text(element)).toContain('Libro de gastos de 2026');
      expect(element.querySelector('.ledger-table')).toBeNull();
      // Por su nombre en cualquier idioma: «Restaurants» es Restaurantes en catalán.
      expect(selectedText(blockSelect(element, 'Restaurants'))).toBe('Restaurantes');
      expect(selectedText(blockSelect(element, 'Hogar'))).toBe('Hogar');
      expect(selectedText(blockSelect(element, 'HIPOTECA'))).toBe('Crear «Hipoteca»');
      const warning = text(element.querySelector('.mapping-actions'));
      expect(warning).toContain('Se crearán estas subcategorías, con el nombre en Català');

      // Las principales no se crean: sin una que se llame como la sección, hay que elegirla.
      const createIn = element.querySelector<HTMLSelectElement>('.create-in select');
      expect(createIn?.getAttribute('aria-invalid')).toBe('true');
      expect(selectedText(createIn ?? null)).toBe('Elige una principal…');
      expect(text(element)).toContain('Elige la principal donde se crean.');
      expect(warning).toContain('Elige la principal de las secciones marcadas');
      expect(button('Crear y continuar')?.disabled).toBe(true);
      const housingId = chooseHousing(element);
      await settled(() =>
        expect(text(element.querySelector('.mapping-actions'))).toContain(
          'Hipoteca y vivienda › Hipoteca',
        ),
      );
      expect(createIn?.getAttribute('aria-invalid')).toBe('false');
      expect(button('Crear y continuar')?.disabled).toBe(false);
      const groupsBefore = (await db.categoryTree()).length;

      // El nombre de la nueva se propone y se puede cambiar; repetido no se puede seguir.
      const name = element.querySelector<HTMLInputElement>('.block-row.nueva .new-name input');
      if (!name) throw new Error('Sin campo de nombre');
      expect(name.value).toBe('Hipoteca');
      name.value = 'Cuota hipoteca';
      name.dispatchEvent(new Event('input'));
      await settled(() => expect(name.getAttribute('aria-invalid')).toBe('true'));
      expect(text(element)).toContain('Ya hay una categoría con ese nombre en el mismo nivel.');
      expect(button('Crear y continuar')?.disabled).toBe(true);
      name.value = 'Préstamo vivienda';
      name.dispatchEvent(new Event('input'));
      await settled(() => expect(button('Crear y continuar')?.disabled).toBe(false));
      expect(selectedText(blockSelect(element, 'HIPOTECA'))).toBe('Crear «Préstamo vivienda»');

      button('Crear y continuar (1)')?.click();
      await settled(() => expect(text(element)).toContain('Paso 2 de 2 · Movimientos'));

      const tree = await db.categoryTree();
      expect(tree).toHaveLength(groupsBefore);
      const housingGroup = tree.find((g) => g.id === housingId);
      const created = housingGroup?.subcategories.find((s) => s.name === 'Préstamo vivienda');
      expect(created).toMatchObject({ sourceLanguage: 'ca', kind: 'gasto' });
      const category = (concept: string) =>
        element.querySelector<HTMLSelectElement>(
          `.ledger-table select[aria-label="Categoría: ${concept}"]`,
        );
      expect(selectedText(category('Pai Mei'))).toBe('Variables › Restaurantes');
      expect(selectedText(category('Transferencia hipoteca'))).toBe(
        'Hipoteca y vivienda › Préstamo vivienda',
      );
    });

    it('después, los movimientos: se completa lo que falta y se guardan', async () => {
      const { element, settled, choose, summary, button, db, accountId } = await setup();
      await choose(ledgerBookFile());
      chooseHousing(element);
      await settled(() => expect(button('Crear y continuar')?.disabled).toBe(false));
      button('Crear y continuar')?.click();
      await settled(() => expect(text(element)).toContain('Paso 2 de 2 · Movimientos'));

      expect(summary()).toMatchObject({ Movimientos: 5, 'Se guardarán': 4, 'Por corregir': 1 });
      expect(button('Guardar')?.disabled).toBe(true);
      expect(text(element)).toContain('Devuelve: Bajera');

      const onlyReview = element.querySelector<HTMLInputElement>('.filters input');
      onlyReview?.click();
      await settled(() => expect(ledgerRows(element)).toHaveLength(1));
      expect(text(ledgerRows(element)[0])).toContain('Fecha de plantilla');

      button('Usar 05/04/2026')?.click();
      await settled(() => expect(summary()['Por corregir']).toBe(0));

      button('Guardar')?.click();
      await settled(() => expect(text(element)).toContain('Movimientos guardados: 5.'));
      expect((await db.allTransactions(accountId)).length).toBe(5);
      const remembered = await db.ledgerCategories();
      expect(Object.keys(remembered).sort()).toEqual([
        'HIPOTECA › HIPOTECA',
        'VARIABLES › Hogar',
        'VARIABLES › Restaurants',
      ]);

      // La segunda vez no hay nada que crear y todo sale como ya guardado.
      button('Importar otro extracto')?.click();
      await settled(() => expect(element.querySelector('input[type="file"]')).not.toBeNull());
      await choose(ledgerBookFile());
      expect(text(element)).toContain('Todos los bloques tienen ya una categoría');
      button('Continuar')?.click();
      await settled(() =>
        expect(summary()).toMatchObject({ 'Ya guardados': 5, 'Se guardarán': 0 }),
      );
    });

    it('avisa de los que se parecen a uno a mano, también al completar la fecha (ADR-0046)', async () => {
      const { element, settled, choose, button, db, accountId } = await setup();
      await db.createTransaction(manual(accountId, '2026-03-15', -975, 'Cena'));
      await db.createTransaction(manual(accountId, '2026-04-05', -27873, 'Hipoteca de abril'));
      await choose(ledgerBookFile());
      chooseHousing(element);
      await settled(() => expect(button('Crear y continuar')?.disabled).toBe(false));
      button('Crear y continuar')?.click();
      await settled(() => expect(text(element)).toContain('Paso 2 de 2 · Movimientos'));

      expect(text(element)).toContain('1 movimiento se parece a uno que añadiste a mano.');
      // «Solo los que hay que revisar» los incluye: este y el que no tiene fecha.
      element.querySelector<HTMLInputElement>('.filters input')?.click();
      await settled(() => expect(ledgerRows(element)).toHaveLength(2));
      expect(text(ledgerRows(element)[0])).toContain('a mano: Cena, 15/03/2026');

      button('Usar 05/04/2026')?.click();
      await settled(() =>
        expect(text(element)).toContain('2 movimientos se parecen a otros que añadiste a mano.'),
      );
      expect(text(element)).toContain('a mano: Hipoteca de abril, 05/04/2026');
    });

    it('sin fecha no se puede guardar, salvo que se descarte la fila', async () => {
      const { element, settled, choose, summary, button } = await setup();
      await choose(ledgerBookFile());
      chooseHousing(element);
      await settled(() => expect(button('Crear y continuar')?.disabled).toBe(false));
      button('Crear y continuar')?.click();
      await settled(() => expect(text(element)).toContain('Paso 2 de 2 · Movimientos'));

      const pending = [
        ...element.querySelectorAll<HTMLInputElement>('.ledger-table input[type="date"]'),
      ].find((input) => input.value === '');
      expect(pending?.getAttribute('aria-invalid')).toBe('true');
      expect(text(element)).toContain('Escribe la fecha de los movimientos marcados');

      pending?.closest('tr')?.querySelector<HTMLInputElement>('input[type="checkbox"]')?.click();
      await settled(() => expect(summary()).toMatchObject({ Descartados: 1, 'Por corregir': 0 }));
      expect(button('Guardar')?.disabled).toBe(false);
    });

    it('un libro sin año en el nombre ni hoja de resumen explica qué hacer', async () => {
      const { element, choose } = await setup();
      const book = ledgerBookFile('gastos.xls');
      // Sin la hoja de resumen no hay de dónde sacar el año: se quita reescribiendo el libro.
      const { read, write, utils } = await import('xlsx');
      const parsed = read(new Uint8Array(await book.arrayBuffer()), { type: 'array' });
      const copy = utils.book_new();
      for (const name of parsed.SheetNames.filter((n) => n !== '2026')) {
        const sheet = parsed.Sheets[name];
        if (sheet) utils.book_append_sheet(copy, sheet, name);
      }
      const bytes = write(copy, { bookType: 'biff8', type: 'array' }) as ArrayBuffer;

      await choose(new File([bytes], 'gastos.xls'));

      expect(text(element)).toContain('No se sabe de qué año es el libro');
    });
  });
});
