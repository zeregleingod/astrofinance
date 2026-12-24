import { TestBed } from '@angular/core/testing';
import { MATERIAL_ANIMATIONS } from '@angular/material/core';
import { DB_WORKER_FACTORY, DbService } from '@services/db/db-service';
import type { ImportBatchInput } from '@domain/imports/import-batch';
import { inProcessDbWorker } from '../../../testing/in-process-db-worker';
import { ImportHistory } from './import-history';

describe('ImportHistory', () => {
  const batch = (accountId: number, dateTo = '2026-09-30'): ImportBatchInput => ({
    accountId,
    profileId: 'bbva',
    institution: 'BBVA',
    ibanLast4: null,
    fileName: 'septiembre.xls',
    fileSha256: 'a'.repeat(64),
    dateFrom: '2026-09-01',
    dateTo,
    openingBalanceCents: null,
    duplicateCount: 0,
    errorCount: 0,
    rows: ['b', 'c'].map((letter) => ({
      opDate: '2026-09-05',
      valueDate: null,
      amountCents: -100,
      balanceAfterCents: null,
      description: `Compra ${letter}`,
      originalDescription: `Compra ${letter}`,
      descriptionSource: 'banco' as const,
      note: null,
      bankReference: null,
      categoryId: null,
      categorySource: 'ninguna' as const,
      ruleId: null,
      dedupeHash: letter.repeat(64),
      bookedDate: null,
      refundOf: null,
    })),
  });

  const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim();
  const dialog = () => document.querySelector('mat-dialog-container');

  async function setup(dateTo?: string) {
    TestBed.configureTestingModule({
      providers: [
        { provide: DB_WORKER_FACTORY, useValue: inProcessDbWorker },
        { provide: MATERIAL_ANIMATIONS, useValue: { animationsDisabled: true } },
      ],
    });
    const db = TestBed.inject(DbService);
    await db.openLocal();
    const id = await db.createAccount({ name: 'Nómina', institution: 'BBVA' });
    const other = await db.createAccount({ name: 'Otra', institution: 'BBVA' });
    await db.commitImport(batch(id, dateTo));
    const fixture = TestBed.createComponent(ImportHistory);
    fixture.componentRef.setInput('account', { id, name: 'Nómina' });
    const element = fixture.nativeElement as HTMLElement;
    const settled = (assertion: () => void) =>
      vi.waitFor(
        async () => {
          await fixture.whenStable();
          assertion();
        },
        { timeout: 5000 },
      );
    await settled(() => expect(element.querySelectorAll('tbody tr')).toHaveLength(1));
    const press = (root: Element | null, name: string) => {
      const found = [...(root?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find((b) =>
        text(b)?.endsWith(name),
      );
      if (!found) throw new Error(`Sin botón ${name}`);
      found.click();
    };
    return { db, id, other, fixture, element, settled, press };
  }

  it('lista las importaciones de la cuenta elegida', async () => {
    const { element, fixture, other, settled } = await setup();
    const cells = [...element.querySelectorAll('tbody td')].map(text);
    expect(cells[0]).toBe('septiembre.xls');
    expect(cells[1]).toMatch(/^\d\d\/\d\d\/\d{4}$/);
    expect(cells[2]).toBe('septiembre de 2026');
    expect(cells[3]).toBe('2');

    fixture.componentRef.setInput('account', { id: other, name: 'Otra' });
    await settled(() => expect(element.querySelector('table')).toBeNull());
  });

  it('un fichero de varios meses dice el primero y el último', async () => {
    const { element } = await setup('2026-11-30');
    expect(text(element.querySelectorAll('tbody td')[2])).toBe(
      'septiembre de 2026 – noviembre de 2026',
    );
  });

  it('deshace tras confirmar, avisando de lo cambiado, y la deja como deshecha', async () => {
    const { db, id, element, settled, press } = await setup();
    const [first] = await db.allTransactions(id);
    if (!first) throw new Error('Sin movimientos');
    await db.saveSplits({
      transactionId: first.id,
      splits: [{ id: null, description: 'Parte', amountCents: -40, categoryId: null }],
    });
    await settled(() => expect(element.querySelector('tbody button')).not.toBeNull());

    press(element, 'Deshacer');
    await settled(() => expect(dialog()).not.toBeNull());
    expect(text(dialog())).toContain(
      'Se borrarán los 2 movimientos guardados en Nómina desde septiembre.xls.',
    );
    expect(text(dialog()?.querySelector('ul'))).toContain('1 lo has cambiado');
    press(dialog(), 'Cancelar');
    await settled(() => expect(dialog()).toBeNull());
    expect(await db.allTransactions(id)).toHaveLength(2);

    press(element, 'Deshacer');
    await settled(() => expect(dialog()).not.toBeNull());
    press(dialog(), 'Deshacer y borrar 2');
    await settled(() => expect(text(element.querySelector('td.action'))).toBe('Deshecha'));
    expect(await db.allTransactions(id)).toEqual([]);
    expect(element.querySelector('tbody button')).toBeNull();
  });

  it('si sus movimientos se han borrado uno a uno, no queda nada que deshacer', async () => {
    const { db, id, element, settled } = await setup();
    for (const { id: movement } of await db.allTransactions(id)) {
      await db.deleteTransaction(movement);
    }
    await settled(() => expect(text(element.querySelector('td.action'))).toBe('Sin movimientos'));
  });

  it('si falla, avisa', async () => {
    const { db, element, settled, press } = await setup();
    vi.spyOn(db, 'importUndoPreview').mockRejectedValueOnce(new Error('x'));
    press(element, 'Deshacer');
    await settled(() =>
      expect(text(element.querySelector('[role="alert"]'))).toContain('No se ha podido deshacer'),
    );
    vi.spyOn(db, 'undoImport').mockRejectedValueOnce(new Error('x'));
    press(element, 'Deshacer');
    await settled(() => expect(dialog()).not.toBeNull());
    expect(element.querySelector('[role="alert"]')).toBeNull();
    press(dialog(), 'Deshacer y borrar 2');
    await settled(() => expect(element.querySelector('[role="alert"]')).not.toBeNull());
  });
});
