import type { CategoryKind } from '../../categories/category-kind';
import {
  CATEGORY_NAME_MAX,
  categoryNameError,
  type CategoryGroup,
  type CategoryNameErrorCode,
} from '../../categories/category-tree';
import { cellLabel } from '../cells';
import type { CategoryOption } from '../import-batch';
import type { LedgerBlock } from './ledger-draft';

/**
 * Primer paso de la importación del libro (ADR-0037): a qué categoría va cada bloque y en qué
 * categoría principal se crean los que no tienen ninguna. Solo se crean subcategorías: las
 * principales no se crean nunca desde la importación, se elige una que ya exista.
 */

/** Una subcategoría que ya existe, `nueva` (se crea con el nombre del bloque) o ninguna. */
export type BlockTarget = number | 'nueva' | null;
/** La categoría principal (existente) en la que se crean los bloques nuevos; `null` = sin elegir. */
export type SectionTarget = number | null;

export interface LedgerCategoryPlan {
  /** Por sección del libro (`VARIABLES`). */
  readonly sections: ReadonlyMap<string, SectionTarget>;
  /** Por bloque (`VARIABLES › Hogar`). */
  readonly blocks: ReadonlyMap<string, BlockTarget>;
  /** El nombre que el usuario ha escrito para lo que se crea, por clave de bloque. */
  readonly names: ReadonlyMap<string, string>;
}

/** Subcategoría que se crea para un bloque; `parentId` es `null` si falta elegir su principal. */
export interface NewLedgerSubcategory {
  readonly key: string;
  readonly name: string;
  readonly section: string;
  readonly parentId: number | null;
  readonly kind: CategoryKind;
}

/** Tipo de las subcategorías nuevas según la sección del libro; las demás, por su principal. */
const SECTION_KINDS: Readonly<Record<string, CategoryKind>> = {
  ingressos: 'ingreso',
  ingresos: 'ingreso',
  estalvi: 'ahorro',
  ahorro: 'ahorro',
};

/**
 * La propuesta inicial. Cada sección va a la principal que se llama igual en algún idioma; si
 * no hay, a la de sus bloques ya emparejados; si tampoco, queda por elegir. Cada bloque va a la subcategoría elegida la última vez (`remembered`), si
 * sigue existiendo, o a la que se llama igual en algún idioma (primero en la principal de su
 * sección); si no hay, se creará.
 */
export function ledgerCategoryPlan(
  blocks: readonly LedgerBlock[],
  tree: readonly CategoryGroup[],
  remembered: Readonly<Record<string, number>>,
): LedgerCategoryPlan {
  const sections = new Map<string, SectionTarget>();
  for (const { section } of blocks) {
    if (!sections.has(section)) {
      sections.set(section, tree.find((g) => namesOf(g).has(cellLabel(section)))?.id ?? null);
    }
  }
  const subIds = new Set(tree.flatMap((g) => g.subcategories.map((s) => s.id)));
  const targets = new Map<string, BlockTarget>();
  for (const b of blocks) {
    const previous = remembered[b.key];
    if (previous !== undefined && subIds.has(previous)) {
      targets.set(b.key, previous);
      continue;
    }
    const label = cellLabel(b.block);
    const ownGroup = sections.get(b.section);
    const ordered = [...tree].sort((a, z) => Number(z.id === ownGroup) - Number(a.id === ownGroup));
    const match = ordered.flatMap((g) => g.subcategories).find((s) => namesOf(s).has(label));
    targets.set(b.key, match?.id ?? 'nueva');
  }
  // Una sección que no se llama como ninguna principal va a la de sus bloques ya emparejados:
  // si «Comunitat de Veins» cae en Suministros, ahí se crean también «Rebut Llum» y los demás.
  const groupOf = new Map(tree.flatMap((g) => g.subcategories.map((s) => [s.id, g.id])));
  for (const b of blocks) {
    const target = targets.get(b.key);
    if (sections.get(b.section) !== null || typeof target !== 'number') continue;
    const groupId = groupOf.get(target);
    if (groupId !== undefined) sections.set(b.section, groupId);
  }
  return { sections, blocks: targets, names: new Map() };
}

export function setBlockTarget(
  plan: LedgerCategoryPlan,
  key: string,
  target: BlockTarget,
): LedgerCategoryPlan {
  return { ...plan, blocks: new Map(plan.blocks).set(key, target) };
}

/** Cambia el nombre con el que se crea un bloque. */
export function setCategoryName(
  plan: LedgerCategoryPlan,
  key: string,
  name: string,
): LedgerCategoryPlan {
  return { ...plan, names: new Map(plan.names).set(key, name) };
}

export function setSectionTarget(
  plan: LedgerCategoryPlan,
  section: string,
  target: SectionTarget,
): LedgerCategoryPlan {
  return { ...plan, sections: new Map(plan.sections).set(section, target) };
}

/** Lo que hay que crear para cumplir el plan, en el orden del libro. */
export function newLedgerCategories(
  plan: LedgerCategoryPlan,
  blocks: readonly LedgerBlock[],
  tree: readonly CategoryGroup[],
): NewLedgerSubcategory[] {
  return blocks
    .filter((b) => plan.blocks.get(b.key) === 'nueva')
    .map((b): NewLedgerSubcategory => {
      const parentId = plan.sections.get(b.section) ?? null;
      return {
        key: b.key,
        name: (plan.names.get(b.key) ?? prettyCategoryName(b.block)).trim(),
        section: b.section,
        parentId,
        kind: kindFor(
          b.section,
          tree.find((g) => g.id === parentId),
        ),
      };
    });
}

/** Las secciones con bloques que se crean y sin principal elegida: así no se puede seguir. */
export function sectionsWithoutGroup(
  plan: LedgerCategoryPlan,
  blocks: readonly LedgerBlock[],
): string[] {
  return [
    ...new Set(
      blocks
        .filter(
          (b) =>
            plan.blocks.get(b.key) === 'nueva' && (plan.sections.get(b.section) ?? null) === null,
        )
        .map((b) => b.section),
    ),
  ];
}

/**
 * Los nombres que no se pueden crear, por clave de bloque: vacíos, de más de 60 caracteres o
 * iguales (en cualquier idioma) a otra subcategoría de la misma principal, ya exista o se vaya a
 * crear ahora.
 */
export function ledgerNameErrors(
  plan: LedgerCategoryPlan,
  blocks: readonly LedgerBlock[],
  tree: readonly CategoryGroup[],
): Map<string, CategoryNameErrorCode> {
  const subcategories = newLedgerCategories(plan, blocks, tree);
  const errors = new Map<string, CategoryNameErrorCode>();
  for (const sub of subcategories) {
    const parent = tree.find((g) => g.id === sub.parentId);
    const existing = parent?.subcategories.flatMap((s) => [...allNames(s)]) ?? [];
    const siblings = subcategories
      .filter((o) => o !== sub && o.parentId === sub.parentId)
      .filter((o) => sub.parentId !== null || o.section === sub.section)
      .map((o) => o.name);
    const error = categoryNameError(sub.name, [...existing, ...siblings]);
    if (error) errors.set(sub.key, error);
  }
  return errors;
}

/**
 * La categoría de cada bloque una vez creadas las nuevas: `created` da el id de cada bloque que
 * se ha creado.
 */
export function blockCategoryIds(
  plan: LedgerCategoryPlan,
  created: ReadonlyMap<string, number>,
): Map<string, number | null> {
  return new Map(
    [...plan.blocks].map(([key, target]) => [
      key,
      target === 'nueva' ? (created.get(key) ?? null) : target,
    ]),
  );
}

/** Las subcategorías asignables del árbol, con su principal delante (`Variables › Hogar`). */
export function categoryOptionsOf(tree: readonly CategoryGroup[]): CategoryOption[] {
  return tree.flatMap((g) =>
    g.subcategories.map((s) => ({ id: s.id, label: `${g.name} › ${s.name}` })),
  );
}

/** `ESTALVI` → `Estalvi`: lo escrito todo en mayúsculas se deja como un nombre normal. */
export function prettyCategoryName(label: string): string {
  const text = label.trim();
  const pretty =
    /\p{L}/u.test(text) && text === text.toLocaleUpperCase('ca')
      ? text.charAt(0) + text.slice(1).toLocaleLowerCase('ca')
      : text;
  return pretty.slice(0, CATEGORY_NAME_MAX);
}

/** El nombre de origen y todas sus traducciones, tal cual. */
function allNames(category: {
  readonly sourceName: string;
  readonly name: string;
  readonly translations: Readonly<Record<string, string>>;
}): Set<string> {
  return new Set([category.sourceName, category.name, ...Object.values(category.translations)]);
}

/** El nombre de origen y todas sus traducciones, normalizados para comparar. */
function namesOf(category: {
  readonly sourceName: string;
  readonly name: string;
  readonly translations: Readonly<Record<string, string>>;
}): Set<string> {
  return new Set(
    [category.sourceName, category.name, ...Object.values(category.translations)].map((n) =>
      cellLabel(n),
    ),
  );
}

/** Por la sección, si dice qué es; si no, el tipo más común en su principal; si no, gasto. */
function kindFor(section: string, parent: CategoryGroup | undefined): CategoryKind {
  const bySection = SECTION_KINDS[cellLabel(section)];
  if (bySection) return bySection;
  const counts = new Map<CategoryKind, number>();
  for (const s of parent?.subcategories ?? []) counts.set(s.kind, (counts.get(s.kind) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'gasto';
}
