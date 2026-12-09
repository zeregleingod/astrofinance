import { TestBed } from '@angular/core/testing';
import { inProcessDbWorker } from '../../../testing/in-process-db-worker';
import { DB_WORKER_FACTORY, DbService, type DbWorker } from './db-service';

/** Los meses de la demo: todo 2026. */
const DEMO_PERIODS = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`);

describe('DbService', () => {
  function setup(factory: () => DbWorker = inProcessDbWorker) {
    const created: DbWorker[] = [];
    TestBed.configureTestingModule({
      providers: [
        {
          provide: DB_WORKER_FACTORY,
          useValue: () => {
            const worker = factory();
            created.push(worker);
            return worker;
          },
        },
      ],
    });
    return { db: TestBed.inject(DbService), created };
  }

  it('sabe si la BD del usuario tiene ya algo suyo; la plantilla y la demo no cuentan', async () => {
    const { db } = setup();
    await db.openLocal();
    expect(db.hasUserData()).toBe(false);

    await db.createCategory({ parentId: null, name: 'Mascotas', color: null });
    expect(db.hasUserData()).toBe(true);

    db.close();
    expect(db.hasUserData()).toBe(false);

    await db.openDemo();
    await db.createCategory({ parentId: null, name: 'Mascotas', color: null });
    expect(db.hasUserData()).toBe(false);
  });

  it('nombra las categorías en el idioma pedido, también al abrir, sin contar como cambio', async () => {
    const { db } = setup();
    await db.useCategoryLanguage('en');
    await db.openLocal();
    expect((await db.categoryTree()).map((group) => group.name)).toContain('Utilities');

    const version = db.dataVersion();
    await db.useCategoryLanguage('ca');

    expect(db.dataVersion()).toBe(version + 1);
    expect(db.hasUserData()).toBe(false);
    expect((await db.categoryTree()).map((group) => group.name)).toContain('Subministraments');
    // El mismo idioma otra vez no repite las consultas.
    await db.useCategoryLanguage('ca');
    expect(db.dataVersion()).toBe(version + 1);
  });

  it('empieza cerrada y sin modo', () => {
    const { db, created } = setup();
    expect(db.status()).toBe('cerrada');
    expect(db.mode()).toBeNull();
    expect(created).toHaveLength(0);
  });

  it('abre la demo en un worker y permite consultarla', async () => {
    const { db } = setup();
    const opening = db.openDemo();
    expect(db.status()).toBe('abriendo');
    await opening;

    expect(db.status()).toBe('lista');
    expect(db.mode()).toBe('demo');
    expect(await db.periods(1)).toEqual([...DEMO_PERIODS]);
    expect((await db.monthReport('2026-09', 1)).period).toBe('2026-09');
    expect((await db.transactions('2026-09', 1)).length).toBeGreaterThan(0);
  });

  it('da de alta categorías y avisa de que los datos han cambiado', async () => {
    const { db } = setup();
    await db.openLocal();
    const version = db.dataVersion();

    const id = await db.createCategory({ parentId: null, name: 'Mascotas', color: '#4F46E5' });
    await db.createCategory({ parentId: id, name: 'Veterinario', kind: 'gasto' });

    expect(db.dataVersion()).toBe(version + 2);
    expect((await db.categoryTree()).at(-1)).toMatchObject({
      id,
      name: 'Mascotas',
      color: '#4F46E5',
      subcategories: [{ name: 'Veterinario', kind: 'gasto' }],
    });
    await expect(
      db.createCategory({ parentId: id, name: 'veterinario', kind: 'gasto' }),
    ).rejects.toMatchObject({ name: 'CategoryError', message: 'nombre-repetido' });
    expect(db.dataVersion()).toBe(version + 2);
  });

  it('cambia y elimina categorías, y avisa de cada cambio', async () => {
    const { db } = setup();
    await db.openDemo();
    const version = db.dataVersion();
    const used = (await db.categoryTree()).find((group) => group.name === 'Variables');
    const [first] = used?.subcategories ?? [];
    if (!used || !first) throw new Error('Sin Variables en la demo');

    await db.updateCategory({ id: used.id, name: 'Día a día', color: '#0EA5E9' });
    await db.updateCategory({ id: first.id, name: first.name, kind: 'ahorro' });
    const changed = (await db.categoryTree()).find((group) => group.id === used.id);
    expect(changed).toMatchObject({ name: 'Día a día', color: '#0EA5E9' });
    expect(changed?.subcategories[0]?.kind).toBe('ahorro');

    expect(await db.deleteCategory(used.id)).toBeGreaterThan(0);
    expect((await db.categoryTree()).map((group) => group.name)).not.toContain('Día a día');
    expect(db.dataVersion()).toBe(version + 3);
    await expect(db.deleteCategory(used.id)).rejects.toMatchObject({
      message: 'categoria-inexistente',
    });
  });

  it('reordena categorías y avisa del cambio', async () => {
    const { db } = setup();
    await db.openDemo();
    const version = db.dataVersion();
    const ids = (await db.categoryTree()).map((group) => group.id).reverse();

    await db.reorderCategories({ parentId: null, ids });

    expect((await db.categoryTree()).map((group) => group.id)).toEqual(ids);
    expect(db.dataVersion()).toBe(version + 1);
    await expect(db.reorderCategories({ parentId: null, ids: ids.slice(1) })).rejects.toMatchObject(
      { name: 'CategoryError', message: 'orden-desfasado' },
    );
  });

  it('exporta la BD y la vuelve a cargar como datos del usuario', async () => {
    const { db } = setup();
    await db.openDemo();
    const bytes = await db.exportFile();
    expect(new TextDecoder().decode(bytes.slice(0, 15))).toBe('SQLite format 3');

    db.close();
    const version = db.dataVersion();
    const restored = await db.restore(bytes);

    expect(restored.transactions).toBeGreaterThan(0);
    expect(db.mode()).toBe('local');
    expect(db.hasUserData()).toBe(true);
    expect(db.dataVersion()).toBeGreaterThan(version);
    expect(await db.periods(1)).toEqual([...DEMO_PERIODS]);
  });

  it('cargar una copia saca de la demo', async () => {
    const { db } = setup();
    await db.openDemo();
    await db.restore(await db.exportFile());
    expect(db.mode()).toBe('local');
  });

  it('un fichero que no vale deja los datos como estaban', async () => {
    const { db } = setup();
    await db.openLocal();
    await db.createCategory({ parentId: null, name: 'Mascotas', color: null });
    const version = db.dataVersion();

    await expect(db.restore(new TextEncoder().encode('no soy una BD'))).rejects.toMatchObject({
      name: 'BackupError',
      message: 'no-es-sqlite',
    });

    expect(db.dataVersion()).toBe(version);
    expect((await db.categoryTree()).at(-1)?.name).toBe('Mascotas');
  });

  it('crea reglas, enseña lo que cambiarían y las aplica al confirmar', async () => {
    const { db } = setup();
    await db.openDemo();
    const [target] = await db.categoryOptions();
    if (!target) throw new Error('Sin categorías en la demo');
    const version = db.dataVersion();

    const id = await db.createRule({ operator: 'regex', pattern: '.', categoryId: target.id });
    await db.updateRule({ id, operator: 'regex', pattern: '^.', categoryId: target.id });
    expect((await db.rules()).at(-1)).toMatchObject({
      id,
      pattern: '^.',
      categoryLabel: target.label,
    });
    await expect(
      db.createRule({ operator: 'regex', pattern: '^.', categoryId: target.id }),
    ).rejects.toMatchObject({ name: 'RuleError', message: 'regla-repetida' });
    expect(db.dataVersion()).toBe(version + 2);

    const changes = await db.previewRules();
    expect(changes.length).toBeGreaterThan(0);
    expect(db.dataVersion()).toBe(version + 2);

    expect(await db.applyRules()).toBe(changes.length);
    expect(db.dataVersion()).toBe(version + 3);
    expect(await db.applyRules()).toBe(0);
    expect(db.dataVersion()).toBe(version + 3);

    await db.deleteRule(id);
    expect((await db.rules()).map((rule) => rule.id)).not.toContain(id);
  });

  it('no crea dos workers si se pide abrir la demo dos veces a la vez', async () => {
    const { db, created } = setup();
    await Promise.all([db.openDemo(), db.openDemo()]);
    await db.openDemo();
    expect(created).toHaveLength(1);
  });

  it('al cerrar termina el worker, cambia la versión de datos y rechaza consultas', async () => {
    const { db, created } = setup();
    await db.openDemo();
    const version = db.dataVersion();

    db.close();

    expect(db.status()).toBe('cerrada');
    expect(db.mode()).toBeNull();
    expect(db.dataVersion()).toBeGreaterThan(version);
    expect((created[0] as ReturnType<typeof inProcessDbWorker>).terminated()).toBe(true);
    await expect(db.periods(1)).rejects.toThrow(/ninguna base de datos/);
  });

  it('pasa a error si el worker no puede abrir la demo', async () => {
    const { db } = setup(() => ({
      postMessage: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      terminate: () => undefined,
    }));
    vi.useFakeTimers();
    const opening = db.openDemo();
    vi.advanceTimersByTime(60_000);
    await expect(opening).rejects.toThrow();
    vi.useRealTimers();
    expect(db.status()).toBe('error');
    expect(db.mode()).toBeNull();
  });
});
