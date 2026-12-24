import { Component, computed, inject, input, linkedSignal, output, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { LANGUAGES, TEXTS } from '@ui/texts';
import { DbService } from '@services/db/db-service';
import type { AccountRow } from '@domain/accounts/account';
import type { CategoryGroup, CategoryNameErrorCode } from '@domain/categories/category-tree';
import type { ImportBatchResult } from '@domain/imports/import-batch';
import type { LedgerIssue } from '@domain/imports/ledger/ledger';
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
  type BlockTarget,
  type SectionTarget,
} from '@domain/imports/ledger/ledger-categories';
import {
  createLedgerDraft,
  editLedgerDraft,
  ledgerBlocks,
  ledgerDraftErrors,
  ledgerDraftToBatch,
  needsReview,
  summarizeLedgerDraft,
  type LedgerDraftEdit,
  type LedgerDraftRow,
} from '@domain/imports/ledger/ledger-draft';
import type { LedgerFile } from '@domain/imports/ledger/ledger-file';
import { findLookalikes, type ManualMovement } from '@domain/imports/lookalike';
import { CentsPipe } from '@ui/format/cents-pipe';
import { fillCount } from '@ui/format/fill-text';
import { IsoDatePipe } from '@ui/format/iso-date-pipe';
import { PeriodLabelPipe } from '@ui/format/period-label-pipe';
import { lookalikeText } from './lookalike-text';

type Step = 'categorias' | 'creando' | 'movimientos';
type RowStatus = 'new' | 'lookalike' | 'duplicate' | 'excluded' | 'invalid';

/** Valor del selector de un bloque: una subcategoría, crearla o ninguna. */
const NEW = 'nueva';
const NONE = '';

const t = TEXTS.imports;

/** Los textos se leen al usarlos, en el idioma de ese momento. */
const STATUS_LABELS: Readonly<Record<RowStatus, () => string>> = {
  new: () => t.statusNew,
  lookalike: () => t.statusLookalike,
  duplicate: () => t.statusDuplicate,
  excluded: () => t.statusExcluded,
  invalid: () => t.statusInvalid,
};

/**
 * Importación del libro de gastos en Excel (ADR-0037), en dos pasos. Primero, las categorías:
 * a cuál va cada bloque del libro y, las que no existen, se crean como subcategorías de una
 * principal que ya exista (con el nombre en el idioma del libro); las principales no se crean. Después, los movimientos, ya en su categoría: se completa lo que falta (sobre todo
 * fechas) y se guardan en la cuenta elegida. Los movimientos no se guardan hasta confirmar.
 */
@Component({
  selector: 'app-ledger-review',
  imports: [
    CentsPipe,
    IsoDatePipe,
    MatButtonModule,
    MatIconModule,
    MatProgressBarModule,
    PeriodLabelPipe,
  ],
  templateUrl: './ledger-review.html',
  styleUrls: ['./import-page.scss', './ledger-review.scss'],
})
export class LedgerReview {
  readonly ledger = input.required<LedgerFile>();
  readonly account = input.required<AccountRow>();
  /** Las categorías de la BD al abrir el libro. */
  readonly tree = input.required<readonly CategoryGroup[]>();
  /** Huellas de los movimientos del libro que ya están guardados. */
  readonly existing = input.required<readonly string[]>();
  /** La categoría que se eligió para cada bloque la última vez. */
  readonly remembered = input.required<Readonly<Record<string, number>>>();
  /** Lo añadido a mano en la cuenta, por si el libro lo trae también (ADR-0046). */
  readonly manual = input.required<readonly ManualMovement[]>();
  readonly saved = output<ImportBatchResult>();
  readonly cancelled = output();

  protected readonly texts = TEXTS;
  protected readonly NEW = NEW;
  protected readonly NONE = NONE;
  private readonly db = inject(DbService);

  protected readonly step = signal<Step>('categorias');
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);
  /** `''` = todos los meses. */
  protected readonly month = signal('');
  protected readonly onlyReview = signal(false);

  protected readonly firstMonth = computed(() => this.ledger().months[0] ?? null);
  protected readonly lastMonth = computed(() => this.ledger().months.at(-1) ?? null);
  /** El nombre del idioma del libro, para avisar de en qué idioma se crean las categorías. */
  protected readonly ledgerLanguage = computed(() => {
    const code = this.ledger().language;
    return LANGUAGES.find((l) => l.code === code)?.name ?? code;
  });

  /* Paso 1: categorías. */

  /** Las categorías de la BD: las del principio y, tras crear las nuevas, las de ahora. */
  private readonly categoryTree = linkedSignal(() => this.tree());
  protected readonly blocks = computed(() => ledgerBlocks(this.ledger().movements));
  private readonly plan = linkedSignal(() =>
    ledgerCategoryPlan(this.blocks(), this.categoryTree(), this.remembered()),
  );
  protected readonly toCreate = computed(() =>
    newLedgerCategories(this.plan(), this.blocks(), this.categoryTree()),
  );
  protected readonly createCount = computed(() => this.toCreate().length);
  protected readonly groups = computed(() => this.categoryTree());
  /** Secciones con subcategorías que crear y sin principal elegida. */
  protected readonly missingGroups = computed(() =>
    sectionsWithoutGroup(this.plan(), this.blocks()),
  );
  /** Mientras falte una principal o haya un nombre que no vale, no se puede seguir. */
  protected readonly blocked = computed(
    () => this.nameErrors().size > 0 || this.missingGroups().length > 0,
  );

  /** Nombre de la principal (existente) en la que se crea una subcategoría nueva. */
  private readonly groupNameFor = computed(() => {
    const tree = this.categoryTree();
    return (parentId: number | null) => tree.find((g) => g.id === parentId)?.name ?? null;
  });

  /** Los bloques agrupados por sección, con lo elegido para cada uno y lo que se crearía. */
  protected readonly sections = computed(() => {
    const plan = this.plan();
    const subcategories = this.toCreate();
    const groupName = this.groupNameFor();
    const errors = this.nameErrors();
    const missing = this.missingGroups();
    const sections = new Map<string, SectionView>();
    for (const block of this.blocks()) {
      const target = plan.blocks.get(block.key) ?? null;
      const created = subcategories.find((sub) => sub.key === block.key);
      const entry = sections.get(block.section) ?? {
        section: block.section,
        title: prettyCategoryName(block.section),
        target: selectValue(plan.sections.get(block.section) ?? null),
        missingGroup: missing.includes(block.section),
        blocks: [],
      };
      entry.blocks.push({
        ...block,
        target: selectValue(target),
        status: target === NEW ? 'nueva' : target === null ? 'ninguna' : 'existente',
        createName: created?.name ?? prettyCategoryName(block.block),
        nameInput: plan.names.get(block.key) ?? prettyCategoryName(block.block),
        nameError: errorText(errors.get(block.key)),
        createdIn: created ? groupName(created.parentId) : null,
      });
      sections.set(block.section, entry);
    }
    return [...sections.values()].map((section) => ({
      ...section,
      createsAny: section.blocks.some((b) => b.status === 'nueva'),
    }));
  });

  /** Los nombres de lo que se crea que no valen: mientras haya alguno no se puede seguir. */
  protected readonly nameErrors = computed(() =>
    ledgerNameErrors(this.plan(), this.blocks(), this.categoryTree()),
  );

  /** Cuántos bloques van a una categoría existente, cuántos a una nueva y cuántos a ninguna. */
  protected readonly counts = computed(() => {
    const targets = [...this.plan().blocks.values()];
    return {
      existing: targets.filter((t) => typeof t === 'number').length,
      created: targets.filter((t) => t === NEW).length,
      none: targets.filter((t) => t === null).length,
    };
  });

  /** Lo que se va a crear, como se verá: `Variables › Menjar`. */
  protected readonly createList = computed(() => {
    const groupName = this.groupNameFor();
    return this.toCreate().map((sub) => {
      const parent = groupName(sub.parentId);
      return { key: sub.key, label: parent === null ? sub.name : `${parent} › ${sub.name}` };
    });
  });

  protected setBlock(key: string, value: string): void {
    this.plan.update((plan) => setBlockTarget(plan, key, parseBlockTarget(value)));
  }

  /** El nombre con el que se crea el bloque `key`. */
  protected setName(key: string, value: string): void {
    this.plan.update((plan) => setCategoryName(plan, key, value));
  }

  protected setSection(section: string, value: string): void {
    const target: SectionTarget = value === NONE ? null : Number(value);
    this.plan.update((plan) => setSectionTarget(plan, section, target));
  }

  /** Crea lo que falta y pasa a los movimientos, ya cada uno en la categoría de su bloque. */
  protected async continue(): Promise<void> {
    if (this.blocked()) return;
    this.error.set(null);
    this.step.set('creando');
    try {
      const created = await this.createCategories();
      const tree = await this.db.categoryTree();
      const ids = blockCategoryIds(this.plan(), created);
      this.blockIds.set(ids);
      this.categoryTree.set(tree);
      this.draft.set(createLedgerDraft(this.ledger(), new Set(this.existing()), ids));
      this.step.set('movimientos');
    } catch {
      // Lo que se haya llegado a crear ya existe: la propuesta se rehace y ahora lo encuentra.
      this.error.set(TEXTS.ledger.createError);
      this.categoryTree.set(await this.db.categoryTree().catch(() => this.categoryTree()));
      this.step.set('categorias');
    }
  }

  /** Crea las subcategorías nuevas en su principal; devuelve el id de cada bloque. */
  private async createCategories(): Promise<Map<string, number>> {
    const language = this.ledger().language;
    const created = new Map<string, number>();
    for (const sub of this.toCreate()) {
      const parentId = sub.parentId;
      if (parentId === null) continue;
      created.set(
        sub.key,
        await this.db.createCategory({ parentId, name: sub.name, kind: sub.kind, language }),
      );
    }
    return created;
  }

  /* Paso 2: movimientos. */

  /** La categoría de cada bloque tras el paso 1: es lo que se recuerda para la próxima vez. */
  private readonly blockIds = signal<ReadonlyMap<string, number | null>>(new Map());
  private readonly draft = signal<readonly LedgerDraftRow[]>([]);
  protected readonly categories = computed(() => categoryOptionsOf(this.categoryTree()));

  protected readonly summary = computed(() => summarizeLedgerDraft(this.draft()));
  protected readonly canSave = computed(
    () => !this.saving() && this.summary().invalid === 0 && this.summary().toSave > 0,
  );

  /** El movimiento a mano al que se parece cada fila; cambia al completar su fecha. */
  private readonly lookalikes = computed(() =>
    findLookalikes(
      this.draft().map((row) => ({
        date: row.date,
        amountCents: row.movement.amountCents,
        duplicate: row.duplicate,
      })),
      this.manual(),
    ),
  );
  /** El aviso de los parecidos que se van a guardar; `null` si no queda ninguno. */
  protected readonly lookalikeNotice = computed(() => {
    const lookalikes = this.lookalikes();
    const count = this.draft().filter((row, i) => row.included && lookalikes[i]).length;
    return count === 0 ? null : fillCount(t.lookalikes, count);
  });

  protected readonly rows = computed(() => {
    const lookalikes = this.lookalikes();
    const movements = this.ledger().movements;
    const month = this.month();
    const onlyReview = this.onlyReview();
    return this.draft()
      .map((row, position) => ({ row, position, lookalike: lookalikes[position] ?? null }))
      .filter(
        ({ row, lookalike }) =>
          (month === '' || row.movement.period === month) &&
          (!onlyReview || needsReview(row) || (row.included && lookalike !== null)),
      )
      .map(({ row, position, lookalike }) => {
        const errors = ledgerDraftErrors(row);
        const status = rowStatus(row, errors.length > 0, lookalike !== null);
        const refundOf = row.movement.refundOf;
        return {
          row,
          position,
          status,
          statusLabel: STATUS_LABELS[status](),
          dateInvalid: errors.includes('date'),
          descriptionInvalid: errors.includes('description'),
          suggestion: row.date === '' ? row.movement.suggestedDate : null,
          refundOf: refundOf === null ? null : (movements[refundOf]?.description ?? null),
          lookalike: lookalike && lookalikeText(lookalike),
          issues: row.movement.issues.map((issue) => issueLabel(issue)),
        };
      });
  });

  protected edit(position: number, change: LedgerDraftEdit): void {
    this.draft.update((rows) => editLedgerDraft(rows, position, change));
  }

  protected setCategory(position: number, value: string): void {
    this.edit(position, { categoryId: value === '' ? null : Number(value) });
  }

  protected async save(): Promise<void> {
    if (!this.canSave()) return;
    this.error.set(null);
    this.saving.set(true);
    try {
      const batch = ledgerDraftToBatch(this.ledger(), this.draft(), this.account().id);
      const result = await this.db.commitImport(batch);
      await this.rememberCategories();
      this.saved.emit(result);
    } catch {
      this.error.set(t.saveError);
    } finally {
      this.saving.set(false);
    }
  }

  /** Recordar las categorías es una comodidad: si falla, lo guardado sigue guardado. */
  private async rememberCategories(): Promise<void> {
    try {
      await this.db.saveLedgerCategories(Object.fromEntries(this.blockIds()));
    } catch {
      // Nada que hacer: la próxima vez se volverán a proponer por nombre.
    }
  }
}

type BlockStatus = 'existente' | 'nueva' | 'ninguna';

interface BlockView {
  readonly key: string;
  readonly section: string;
  readonly block: string;
  readonly count: number;
  readonly totalCents: number;
  /** Valor del selector: el id, `nueva` o `''`. */
  readonly target: string;
  readonly status: BlockStatus;
  /** Nombre con el que se crea si es nueva (`ESTALVI` → `Estalvi`), ya recortado. */
  readonly createName: string;
  /** Lo escrito en el campo del nombre, tal cual. */
  readonly nameInput: string;
  readonly nameError: string | null;
  /** Principal en la que se crea, si es nueva. */
  readonly createdIn: string | null;
}

interface SectionView {
  readonly section: string;
  /** La sección como nombre legible (`PRESTECS I FINANCIACIONS` → `Prestecs i financiacions`). */
  readonly title: string;
  /** La principal elegida (id) o `''` si falta. */
  readonly target: string;
  /** Tiene subcategorías que crear y aún no se ha elegido en qué principal. */
  readonly missingGroup: boolean;
  readonly blocks: BlockView[];
}

function errorText(code: CategoryNameErrorCode | undefined): string | null {
  return code ? TEXTS.ledger.nameErrors[code] : null;
}

function selectValue(target: BlockTarget | SectionTarget): string {
  return target === null ? NONE : String(target);
}

function parseBlockTarget(value: string): BlockTarget {
  if (value === NEW) return NEW;
  return value === NONE ? null : Number(value);
}

function rowStatus(row: LedgerDraftRow, invalid: boolean, lookalike: boolean): RowStatus {
  if (row.duplicate) return 'duplicate';
  if (!row.included) return 'excluded';
  if (invalid) return 'invalid';
  return lookalike ? 'lookalike' : 'new';
}

function issueLabel(issue: LedgerIssue): string {
  return TEXTS.ledger.issues[issue];
}
