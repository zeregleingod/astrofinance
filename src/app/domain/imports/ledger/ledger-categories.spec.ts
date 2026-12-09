import type { CategoryGroup, Subcategory } from '../../categories/category-tree';
import type { CategoryKind } from '../../categories/category-kind';
import type { LedgerBlock } from './ledger-draft';
import {
  blockCategoryIds,
  categoryOptionsOf,
  ledgerCategoryPlan,
  ledgerNameErrors,
  newLedgerCategories,
  prettyCategoryName,
  sectionsWithoutGroup,
  setCategoryName,
  setBlockTarget,
  setSectionTarget,
  type LedgerCategoryPlan,
} from './ledger-categories';

let nextId = 1;
function sub(name: string, kind: CategoryKind, translations: Record<string, string> = {}) {
  return {
    id: nextId++,
    name,
    sourceName: name,
    sourceLanguage: 'es',
    translations,
    kind,
    transactionCount: 0,
  } satisfies Subcategory;
}
function group(
  name: string,
  subcategories: readonly Subcategory[],
  translations: Record<string, string> = {},
): CategoryGroup {
  return {
    id: nextId++,
    name,
    sourceName: name,
    sourceLanguage: 'es',
    translations,
    color: null,
    transactionCount: 0,
    subcategories,
  };
}

const HOGAR = sub('Hogar', 'gasto', { ca: 'Llar' });
const ROPA = sub('Ropa', 'gasto', { ca: 'Roba' });
const NOMINA = sub('Nómina', 'ingreso', { ca: 'Nòmina' });
const VARIABLES = group('Variables', [HOGAR, ROPA]);
const INGRESOS = group('Ingresos', [NOMINA], { ca: 'Ingressos' });
const TREE = [INGRESOS, VARIABLES];

function block(section: string, name: string, count = 1, totalCents = -100): LedgerBlock {
  return { key: `${section} › ${name}`, section, block: name, count, totalCents };
}

const BLOCKS = [
  block('INGRESSOS', 'INGRÉS', 1, 100000),
  block('ESTALVI', 'Estalvi Goin'),
  block('VARIABLES', 'Roba'),
  block('VARIABLES', 'Menjar'),
];

function plan(remembered: Record<string, number> = {}): LedgerCategoryPlan {
  return ledgerCategoryPlan(BLOCKS, TREE, remembered);
}

describe('libro de gastos: plan de categorías', () => {
  it('empareja secciones y bloques por su nombre en cualquier idioma; lo demás, se crea', () => {
    const { sections, blocks } = plan();
    expect(Object.fromEntries(sections)).toEqual({
      INGRESSOS: INGRESOS.id,
      // Las principales no se crean: sin una que se llame igual, queda por elegir.
      ESTALVI: null,
      VARIABLES: VARIABLES.id,
    });
    expect(Object.fromEntries(blocks)).toEqual({
      'INGRESSOS › INGRÉS': 'nueva',
      'ESTALVI › Estalvi Goin': 'nueva',
      'VARIABLES › Roba': ROPA.id,
      'VARIABLES › Menjar': 'nueva',
    });
  });

  it('una sección sin nombre conocido va a la principal donde caen sus otros bloques', () => {
    const blocks = [block('SUMINISTRAMENTS', 'Rebut Llum'), block('SUMINISTRAMENTS', 'Llar')];
    const { sections } = ledgerCategoryPlan(blocks, TREE, {});
    expect(sections.get('SUMINISTRAMENTS')).toBe(VARIABLES.id);
  });

  it('usa lo elegido la última vez si la categoría sigue existiendo', () => {
    const { blocks } = plan({ 'INGRESSOS › INGRÉS': NOMINA.id, 'VARIABLES › Menjar': 999 });
    expect(blocks.get('INGRESSOS › INGRÉS')).toBe(NOMINA.id);
    expect(blocks.get('VARIABLES › Menjar')).toBe('nueva');
  });

  it('lista las subcategorías que se van a crear, con nombre legible, su principal y su tipo', () => {
    expect(newLedgerCategories(plan(), BLOCKS, TREE)).toEqual([
      {
        key: 'INGRESSOS › INGRÉS',
        name: 'Ingrés',
        section: 'INGRESSOS',
        parentId: INGRESOS.id,
        kind: 'ingreso',
      },
      {
        key: 'ESTALVI › Estalvi Goin',
        name: 'Estalvi Goin',
        section: 'ESTALVI',
        parentId: null,
        kind: 'ahorro',
      },
      {
        key: 'VARIABLES › Menjar',
        name: 'Menjar',
        section: 'VARIABLES',
        parentId: VARIABLES.id,
        kind: 'gasto',
      },
    ]);
  });

  it('una sección con bloques que se crean necesita una principal existente', () => {
    expect(sectionsWithoutGroup(plan(), BLOCKS)).toEqual(['ESTALVI']);
    expect(
      sectionsWithoutGroup(setBlockTarget(plan(), 'ESTALVI › Estalvi Goin', null), BLOCKS),
    ).toEqual([]);
    expect(sectionsWithoutGroup(setSectionTarget(plan(), 'ESTALVI', VARIABLES.id), BLOCKS)).toEqual(
      [],
    );
  });

  it('los bloques nuevos van a la principal que se elija para su sección', () => {
    const current = setSectionTarget(plan(), 'ESTALVI', VARIABLES.id);
    const created = newLedgerCategories(current, BLOCKS, TREE);
    expect(created.find((s) => s.section === 'ESTALVI')).toMatchObject({
      parentId: VARIABLES.id,
      kind: 'ahorro',
    });
  });

  it('en una principal existente, sin sección conocida, toma el tipo de sus subcategorías', () => {
    const blocks = [block('ALTRES', 'Varis')];
    const current = setSectionTarget(ledgerCategoryPlan(blocks, TREE, {}), 'ALTRES', INGRESOS.id);
    expect(newLedgerCategories(current, blocks, TREE)[0]?.kind).toBe('ingreso');
  });

  it('con las categorías ya creadas, da la de cada bloque', () => {
    const current = setBlockTarget(plan(), 'VARIABLES › Menjar', HOGAR.id);
    const ids = blockCategoryIds(current, new Map([['INGRESSOS › INGRÉS', 77]]));
    expect(Object.fromEntries(ids)).toEqual({
      'INGRESSOS › INGRÉS': 77,
      'ESTALVI › Estalvi Goin': null,
      'VARIABLES › Roba': ROPA.id,
      'VARIABLES › Menjar': HOGAR.id,
    });
  });

  it('las opciones de categoría salen del árbol, con su principal delante', () => {
    expect(categoryOptionsOf(TREE).map((o) => o.label)).toEqual([
      'Ingresos › Nómina',
      'Variables › Hogar',
      'Variables › Ropa',
    ]);
  });
});

describe('libro de gastos: nombre de lo que se crea', () => {
  it('se propone el del libro y se puede cambiar', () => {
    const current = setCategoryName(plan(), 'VARIABLES › Menjar', '  Supermercado  ');
    expect(newLedgerCategories(current, BLOCKS, TREE).map((s) => s.name)).toEqual([
      'Ingrés',
      'Estalvi Goin',
      'Supermercado',
    ]);
  });

  it('no hay errores con los nombres propuestos', () => {
    expect(ledgerNameErrors(plan(), BLOCKS, TREE).size).toBe(0);
  });

  it('avisa del nombre vacío, demasiado largo o repetido entre hermanas', () => {
    const named = (key: string, name: string, base = plan()) => setCategoryName(base, key, name);
    const errors = (current: LedgerCategoryPlan) =>
      Object.fromEntries(ledgerNameErrors(current, BLOCKS, TREE));

    expect(errors(named('VARIABLES › Menjar', ' '))).toEqual({
      'VARIABLES › Menjar': 'nombre-vacio',
    });
    expect(errors(named('VARIABLES › Menjar', 'x'.repeat(61)))).toEqual({
      'VARIABLES › Menjar': 'nombre-largo',
    });
    // Con una que ya existe, también por su traducción: «Llar» es Hogar.
    expect(errors(named('VARIABLES › Menjar', 'llar'))).toEqual({
      'VARIABLES › Menjar': 'nombre-repetido',
    });
    // Dos nuevas con el mismo nombre en la misma principal: las dos.
    const both = named(
      'VARIABLES › Menjar',
      'Varios',
      named('VARIABLES › Roba', 'varios', setBlockTarget(plan(), 'VARIABLES › Roba', 'nueva')),
    );
    expect(errors(both)).toEqual({
      'VARIABLES › Roba': 'nombre-repetido',
      'VARIABLES › Menjar': 'nombre-repetido',
    });
  });

  it('lo que no se va a crear no se valida', () => {
    const current = setCategoryName(
      setBlockTarget(plan(), 'VARIABLES › Menjar', HOGAR.id),
      'VARIABLES › Menjar',
      '',
    );
    expect(ledgerNameErrors(current, BLOCKS, TREE).size).toBe(0);
  });
});

describe('libro de gastos: nombres', () => {
  it('pasa a minúsculas lo escrito todo en mayúsculas, y respeta lo demás', () => {
    expect(prettyCategoryName('ESTALVI')).toBe('Estalvi');
    expect(prettyCategoryName('PRESTECS I FINANCIACIONS')).toBe('Prestecs i financiacions');
    expect(prettyCategoryName('Estalvi CONJUNT')).toBe('Estalvi CONJUNT');
    expect(prettyCategoryName('x'.repeat(80))).toHaveLength(60);
  });
});
