import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { DB_WORKER_FACTORY, DbService } from '@services/db/db-service';
import { TODAY } from '@services/period/today';
import { inProcessDbWorker } from '../../../testing/in-process-db-worker';
import { FixedPaymentsPage } from './fixed-payments-page';

/** Alta, edición y baja de financiaciones desde la pestaña (ADR-0041). */
describe('LoanDialog', () => {
  afterEach(() => document.querySelector('.cdk-overlay-container')?.replaceChildren());

  // Sin `\s`: también casaría con el espacio duro que precede a «€».
  const text = (el: Element | null | undefined) =>
    el?.textContent?.replace(/[ \t\r\n]+/g, ' ').trim();

  async function setup() {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: DB_WORKER_FACTORY, useValue: inProcessDbWorker },
        { provide: TODAY, useValue: () => '2026-12-09' },
      ],
    });
    const db = TestBed.inject(DbService);
    await db.openDemo();
    const fixture = TestBed.createComponent(FixedPaymentsPage);
    fixture.componentRef.setInput('pestana', 'financiaciones');
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;

    const settled = async (assertion: () => void) => {
      await vi.waitFor(
        async () => {
          await fixture.whenStable();
          assertion();
        },
        { timeout: 5000 },
      );
    };
    const dialog = () => document.querySelector<HTMLElement>('app-loan-dialog');
    const buttons = (root: ParentNode | null) => [
      ...(root?.querySelectorAll<HTMLButtonElement>('button') ?? []),
    ];
    const button = (name: string, root: ParentNode | null = dialog()) => {
      const found = buttons(root).find((b) => text(b) === name);
      if (!found) throw new Error(`Sin botón ${name}`);
      return found;
    };
    const click = async (name: string, root?: ParentNode | null) => {
      button(name, root).click();
      await fixture.whenStable();
    };
    const field = (label: string) => {
      const formField = [...(dialog()?.querySelectorAll('mat-form-field') ?? [])].find(
        (f) => text(f.querySelector('mat-label')) === label,
      );
      const control = formField?.querySelector<HTMLInputElement>('input');
      if (!control) throw new Error(`Sin campo ${label}`);
      return control;
    };
    const fill = async (label: string, value: string) => {
      const control = field(label);
      control.value = value;
      control.dispatchEvent(new Event('input', { bubbles: true }));
      control.dispatchEvent(new Event('change', { bubbles: true }));
      control.dispatchEvent(new Event('blur'));
      await fixture.whenStable();
    };
    const fillLoan = async (name: string, quota: string, count: string, date: string) => {
      await fill('Nombre', name);
      await fill('Cuota mensual', quota);
      await fill('Número de cuotas', count);
      await fill('Fecha de la primera cuota', date);
    };
    const alerts = () => [...(dialog()?.querySelectorAll('.alert') ?? [])].map(text);
    const cards = () => [...element.querySelectorAll('.loan h4')].map(text);
    const openAdd = async () => {
      element.querySelector<HTMLButtonElement>('.add-loan')?.click();
      await settled(() => expect(dialog()).not.toBeNull());
    };
    /** Abre el menú de una tarjeta y pulsa una de sus opciones. */
    const menu = async (card: string, option: string) => {
      const trigger = [...element.querySelectorAll<HTMLButtonElement>('.loan-menu')].find(
        (b) => b.getAttribute('aria-label') === `Opciones de ${card}`,
      );
      trigger?.click();
      await fixture.whenStable();
      await click(option, document.querySelector('.mat-mdc-menu-panel'));
    };
    const rows = () =>
      [...(dialog()?.querySelectorAll('.rows > li') ?? [])].map((li) =>
        text(li.querySelector('.status')),
      );
    return {
      db,
      fixture,
      element,
      settled,
      dialog,
      button,
      click,
      field,
      fill,
      fillLoan,
      alerts,
      cards,
      openAdd,
      menu,
      rows,
    };
  }

  it('no deja seguir con los datos vacíos y dice qué falta en cada campo', async () => {
    const { openAdd, click, alerts, dialog } = await setup();
    await openAdd();
    expect(text(dialog()?.querySelector('h2'))).toBe('Añadir financiación');
    await click('Guardar');
    expect(alerts()).toEqual([
      'Escribe un nombre.',
      'Escribe un importe mayor que 0, como 45,50.',
      'Entre 1 y 600 cuotas.',
      'Escribe una fecha válida (dd/mm/aaaa).',
    ]);
    expect(document.activeElement).toBe(dialog()?.querySelector('#loan-name'));
  });

  it('enseña el resumen mientras se escribe', async () => {
    const { openAdd, fillLoan, dialog } = await setup();
    await openAdd();
    await fillLoan('Gimnasio a plazos', '39,90', '12', '02/06/2026');
    const preview = text(dialog()?.querySelector('.preview'));
    expect(preview).toContain('12 cuotas de 39,90 €');
    expect(preview).toContain('Total 478,80 €');
    expect(preview).toContain('Ya vencidas 7');
    expect(dialog()?.querySelectorAll('.dots span')).toHaveLength(12);
  });

  it('sin cuotas vencidas guarda en un paso y la financiación aparece en la pestaña', async () => {
    const { openAdd, fillLoan, click, settled, dialog, cards } = await setup();
    await openAdd();
    await fillLoan('Bicicleta', '50,00', '10', '05/01/2027');
    await click('Guardar');
    await settled(() => expect(dialog()).toBeNull());
    await settled(() => expect(cards()).toContain('Bicicleta'));
  });

  it('no deja repetir el nombre de otra financiación', async () => {
    const { openAdd, fillLoan, click, settled, alerts, dialog } = await setup();
    await openAdd();
    await fillLoan('Portátil', '50,00', '10', '05/01/2027');
    await click('Guardar');
    await settled(() => expect(alerts()).toContain('Ya tienes una financiación que se llama así.'));
    expect(dialog()).not.toBeNull();
  });

  it('con cuotas vencidas pide su movimiento y permite marcarlas a mano', async () => {
    const { openAdd, fillLoan, click, settled, dialog, rows, element } = await setup();
    await openAdd();
    await fillLoan('Gimnasio a plazos', '39,90', '12', '02/06/2026');
    await click('Siguiente');
    await settled(() => expect(rows()).toHaveLength(7));
    // Los cargos de 39,90 € de la demo ya pagan otra cosa: ninguna se encuentra sola.
    expect(rows().every((r) => r === 'No encontrada')).toBe(true);

    const first = dialog()?.querySelector('#loan-row-1');
    await click('Buscar movimiento', first);
    await settled(() => expect(first?.querySelector('app-installment-search')).not.toBeNull());
    const taken = first?.querySelector<HTMLInputElement>('input[type="radio"]');
    expect(taken?.disabled).toBe(true);
    expect(text(first?.querySelector('.results small'))).toContain('Ya enlazado');
    await click('Pagada, pero no está en mis movimientos', first);
    expect(rows()[0]).toBe('✓ Pagada, sin movimiento');

    await click('Buscar movimiento', dialog()?.querySelector('#loan-row-2'));
    await click('Dejarla pendiente', dialog()?.querySelector('#loan-row-2'));
    expect(rows()[1]).toBe('Pendiente');

    await click('Guardar financiación');
    await settled(() => expect(dialog()).toBeNull());
    await settled(() => {
      const gym = [...element.querySelectorAll('.loan')].find(
        (card) => text(card.querySelector('h4')) === 'Gimnasio a plazos',
      );
      // Solo la primera cuota se da por pagada: la segunda quedó pendiente.
      expect(text(gym)).toContain('1 de 12 cuotas pagadas');
    });
  });

  it('edita una financiación con sus datos ya puestos', async () => {
    const { menu, settled, dialog, field, fill, click, cards } = await setup();
    await menu('Móvil', 'Editar');
    await settled(() => expect(dialog()).not.toBeNull());
    expect(text(dialog()?.querySelector('h2'))).toBe('Editar financiación');
    await settled(() => expect(field('Nombre').value).toBe('Móvil'));
    await fill('Nombre', 'Móvil nuevo');
    await click('Siguiente');
    await settled(() => expect(dialog()?.querySelector('.rows')).not.toBeNull());
    await click('Guardar financiación');
    await settled(() => expect(dialog()).toBeNull());
    await settled(() => expect(cards()).toContain('Móvil nuevo'));
  });

  it('terminar antes la pasa a terminadas y borrar la quita', async () => {
    const { menu, settled, cards, click, element } = await setup();
    await menu('Móvil', 'Terminar antes');
    await settled(() => expect(document.querySelector('mat-dialog-container')).not.toBeNull());
    await click('Terminar', document.querySelector('mat-dialog-container'));
    await settled(() => expect(cards()).not.toContain('Móvil'));
    expect(text(element.querySelector('details.ended summary'))).toBe('Terminadas (4)');

    await menu('Portátil', 'Borrar');
    await settled(() => expect(document.querySelector('mat-dialog-container')).not.toBeNull());
    await click('Borrar', document.querySelector('mat-dialog-container'));
    await settled(() => expect(cards()).toEqual(['Hipoteca']));
  });
});
