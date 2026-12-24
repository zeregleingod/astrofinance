import { LiveAnnouncer } from '@angular/cdk/a11y';
import { CdkDrag, type CdkDragDrop, CdkDropList, moveItemInArray } from '@angular/cdk/drag-drop';
import {
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  resource,
  signal,
  viewChild,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { TEXTS } from '@ui/texts';
import { Viewport } from '@services/viewport/viewport';
import { AccountSelection } from '@services/accounts/account-selection';
import { DbService } from '@services/db/db-service';
import { TODAY } from '@services/period/today';
import {
  summaryOrigin,
  type SummaryOrigin,
  type SummaryTotal,
} from '@domain/reports/summary-origin';
import {
  applyTransactionFilter,
  isFiltering,
  monthFilter,
  NO_FILTER,
  transactionFilterOptions,
  type TransactionFilter,
} from '@domain/reports/transaction-filter';
import { canSplit, type TransactionRow } from '@domain/reports/transaction-row';
import {
  filterTransactions,
  linkDescriptions,
  linkedIds,
  nextSort,
  sortTransactions,
  type LinkLabels,
  type TableLabels,
  type TransactionSort,
  type TransactionSortKey,
} from '@domain/reports/transaction-table';
import { EmptyState } from '@ui/empty-state/empty-state';
import { CentsPipe } from '@ui/format/cents-pipe';
import { IsoDatePipe } from '@ui/format/iso-date-pipe';
import { PeriodLabelPipe } from '@ui/format/period-label-pipe';
import {
  minWidth,
  moveBorder,
  parseWidths,
  type ColumnWidths,
  type MeasuredWidths,
} from './column-widths';
import { TransactionCards } from './transaction-cards';
import { TransactionCreateDialog, type TransactionCreateData } from './transaction-create-dialog';
import {
  TransactionEditDialog,
  type TransactionEditData,
  type TransactionEditResult,
} from './transaction-edit-dialog';
import { TransactionFilters } from './transaction-filters';
import { TransactionRefundDialog, type TransactionRefundData } from './transaction-refund-dialog';
import { TransactionSplitDialog, type TransactionSplitData } from './transaction-split-dialog';

/** Tabla de una línea por movimiento o una ficha por movimiento con todo a la vista. */
type Density = 'compact' | 'detailed';

interface Column {
  readonly key: TransactionSortKey;
  readonly label: string;
  readonly numeric?: boolean;
}

const t = TEXTS.transactions;

/**
 * Clave de `localStorage` con los anchos de las columnas de Movimientos (ADR-0036): solo números
 * por columna, sin datos financieros.
 */
export const WIDTHS_STORAGE_KEY = 'astrofinance.movimientos.anchos';

/** Las columnas con ancho propio; la descripción se queda con el resto. */
const RESIZABLE_KEYS: readonly TransactionSortKey[] = [
  'bookedDate',
  'account',
  'category',
  'amount',
  'notes',
];

/** El nombre de cada total del resumen, como se ve en él. */
const SUMMARY_TOTAL_NAMES: Record<SummaryTotal, () => string> = {
  ingresos: () => TEXTS.dashboard.income,
  gastos: () => TEXTS.dashboard.expense,
  ahorro: () => TEXTS.dashboard.savings,
  balance: () => TEXTS.dashboard.balance,
  pendiente: () => TEXTS.dashboard.pending,
};

/** Los textos se leen al usarlos, en el idioma de ese momento. */
const LABELS: TableLabels = {
  get shared() {
    return t.shared;
  },
  get reimbursement() {
    return t.reimbursement;
  },
  get transfer() {
    return t.transfer;
  },
  get installment() {
    return t.installment;
  },
  get split() {
    return t.split;
  },
  get uncategorized() {
    return TEXTS.dashboard.uncategorized;
  },
};

const LINK_LABELS: LinkLabels = t.links;

/** Una columna de la tabla; su nombre es el de su clave en los textos. */
function column(key: TransactionSortKey, numeric = false): Column {
  return {
    key,
    numeric,
    get label() {
      return t[key];
    },
  };
}

/**
 * Lista de todos los movimientos, con filtros que se aplican al pulsar «Filtrar», búsqueda al
 * escribir y orden por columna. Cada movimiento se edita en un diálogo (T5.2, ADR-0016) y se
 * puede dividir en submovimientos, que se ven debajo de él (ADR-0019). A un gasto se le vinculan
 * los ingresos que lo devuelven, que también se ven debajo (ADR-0021). Desde un movimiento
 * vinculado se ven solo él y los vinculados con él (ADR-0022).
 */
@Component({
  selector: 'app-transactions-page',
  host: { '[class.resizing]': 'resizing()' },
  imports: [
    CdkDrag,
    CdkDropList,
    CentsPipe,
    EmptyState,
    IsoDatePipe,
    MatButtonModule,
    MatButtonToggleModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    NgTemplateOutlet,
    PeriodLabelPipe,
    TransactionCards,
    TransactionFilters,
  ],
  templateUrl: './transactions-page.html',
  styleUrl: './transactions-page.scss',
})
export class TransactionsPage {
  protected readonly texts = TEXTS;
  protected readonly canSplit = canSplit;
  protected readonly db = inject(DbService);
  protected readonly accounts = inject(AccountSelection);
  private readonly announcer = inject(LiveAnnouncer);
  private readonly injector = inject(Injector);
  private readonly dialog = inject(MatDialog);
  private readonly today = inject(TODAY);
  private readonly addButton = viewChild('addButton', { read: ElementRef });

  /** Si no cabe la tabla, tarjetas; en móvil, además, los filtros plegados. */
  protected readonly viewport = inject(Viewport);
  protected readonly compact = this.viewport.compact;
  protected readonly filtersOpen = signal(false);

  /**
   * Con sitio para la tabla, el usuario elige entre ella y las fichas; siempre se empieza por la
   * compacta. Sin sitio, siempre fichas.
   */
  protected readonly density = signal<Density>('compact');
  protected readonly showTable = computed(
    () => this.viewport.wide() && this.density() === 'compact',
  );
  private readonly filtersToggle = viewChild('filtersToggle', { read: ElementRef });
  private readonly toolbar = viewChild('toolbar', { read: ElementRef });
  private readonly headerRow = viewChild('headerRow', { read: ElementRef });
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  constructor() {
    // La cabecera de la tabla se queda fija justo debajo de la barra de búsqueda y filtros, cuyo
    // alto cambia cuando los filtros saltan de línea, se despliegan o explican un error.
    const host = this.host;
    effect((onCleanup) => {
      const toolbar = this.toolbar()?.nativeElement as HTMLElement | undefined;
      const view = host.ownerDocument.defaultView;
      if (!toolbar || !view || !('ResizeObserver' in view)) return;
      const observer = new view.ResizeObserver(() =>
        host.style.setProperty('--toolbar-height', `${toolbar.offsetHeight}px`),
      );
      observer.observe(toolbar);
      onCleanup(() => observer.disconnect());
    });

    this.applyWidths(this.widths());

    // El ancho de cada columna, para los separadores que la redimensionan (ADR-0036): cambia al
    // arrastrarlos, al reordenar las columnas y con el ancho de la ventana.
    effect((onCleanup) => {
      const row = this.headerRow()?.nativeElement as HTMLElement | undefined;
      const view = host.ownerDocument.defaultView;
      if (!row || !view || !('ResizeObserver' in view)) return;
      const observer = new view.ResizeObserver(() => this.measured.set(this.measure()));
      for (const cell of row.querySelectorAll('th')) observer.observe(cell);
      onCleanup(() => observer.disconnect());
    });
  }

  /** `?mes=AAAA-MM`: llegar con un mes equivale a filtrar por sus fechas. */
  readonly mes = input<string>();

  /**
   * `?origen=gastos` (con `?mes=`): llegar desde un total del resumen enseña los movimientos que
   * lo forman (ADR-0017). Sin acotar por fechas: hay Bizums que suman en el mes de su gasto.
   */
  readonly origen = input<string>();

  /** El total del resumen del que se viene; el usuario puede quitarlo. */
  protected readonly origin = linkedSignal<SummaryOrigin | null>(() =>
    summaryOrigin(this.mes(), this.origen()),
  );

  protected readonly originName = (total: SummaryTotal) => SUMMARY_TOTAL_NAMES[total]();

  /**
   * El movimiento del que se enseñan solo él y sus vinculados (ADR-0022), por encima de los
   * filtros y la búsqueda; buscar, filtrar o cambiar de origen lo quita.
   */
  private readonly linkedTo = linkedSignal<unknown, number | null>({
    source: () => [this.query(), this.filter(), this.origin()],
    computation: () => null,
  });

  /** Filas que se pintan de entrada y cada vez que se pide ver más. */
  readonly pageSize = signal(200);

  /** El filtro aplicado; el formulario de filtros lo cambia al pulsar «Filtrar». */
  protected readonly filter = linkedSignal<TransactionFilter>(() =>
    summaryOrigin(this.mes(), this.origen()) ? NO_FILTER : monthFilter(this.mes()),
  );

  /** En el orden elegido por el usuario; se conserva al filtrar. */
  protected readonly columns = signal<readonly Column[]>([
    column('bookedDate'),
    column('account'),
    column('description'),
    column('category'),
    column('amount', true),
    column('notes'),
  ]);

  /** Los anchos que ha fijado el usuario, en px; se recuerdan en este navegador (ADR-0036). */
  protected readonly widths = signal<ColumnWidths>(this.readWidths());
  /** El ancho de cada columna en pantalla, en px. */
  protected readonly measured = signal<MeasuredWidths>({});
  /** Se está arrastrando un borde: el cursor de redimensionar en toda la página. */
  protected readonly resizing = signal(false);
  protected readonly minWidth = minWidth;

  protected readonly query = signal('');
  protected readonly sort = signal<TransactionSort>({ key: 'bookedDate', direction: 'desc' });

  /** Los de la cuenta elegida (ADR-0035); sin ninguna cuenta, ninguno. */
  private readonly transactions = resource({
    params: () =>
      this.db.ready() && this.accounts.loaded()
        ? { version: this.db.dataVersion(), accountId: this.accounts.accountId() }
        : undefined,
    loader: ({ params, abortSignal }) =>
      params.accountId === null
        ? Promise.resolve<readonly TransactionRow[]>([])
        : this.db.allTransactions(params.accountId, abortSignal),
  });

  /** Conserva la lista anterior mientras se recarga tras un cambio, para que no parpadee. */
  private readonly all = linkedSignal<
    readonly TransactionRow[] | undefined,
    readonly TransactionRow[] | undefined
  >({
    source: () => (this.transactions.hasValue() ? this.transactions.value() : undefined),
    computation: (value, previous) => value ?? previous?.value,
  });

  /** Los movimientos que forman el total del resumen del que se viene. */
  private readonly originIds = resource({
    params: () => {
      const origin = this.origin();
      const accountId = this.accounts.accountId();
      return origin && accountId !== null && this.db.ready()
        ? { origin, accountId, version: this.db.dataVersion() }
        : undefined;
    },
    loader: ({ params, abortSignal }) =>
      this.db.summaryTransactionIds(params.origin, params.accountId, abortSignal),
  });

  /** Las subcategorías que se pueden asignar al editar un movimiento. */
  private readonly categories = resource({
    params: () => (this.db.ready() ? { version: this.db.dataVersion() } : undefined),
    loader: ({ abortSignal }) => this.db.categoryOptions(abortSignal),
  });

  protected readonly loaded = computed(
    () => this.all() !== undefined && (this.origin() === null || this.originIds.hasValue()),
  );
  protected readonly total = computed(() => this.all()?.length ?? 0);
  protected readonly options = computed(() => transactionFilterOptions(this.all() ?? []));

  /** El movimiento de la vista de vinculados, ya recargado si ha cambiado. */
  protected readonly linkedRow = computed(() => {
    const id = this.linkedTo();
    return id === null ? null : (this.all()?.find((row) => row.id === id) ?? null);
  });

  /** Los que cumplen los filtros y la búsqueda (o los vinculados), ya ordenados. */
  private readonly matching = computed(() => {
    const linked = this.linkedRow();
    if (linked) {
      const shown = linkedIds(linked);
      const rows = (this.all() ?? []).filter((row) => shown.has(row.id));
      return sortTransactions(rows, this.sort(), LABELS);
    }
    const ids = this.origin() && this.originIds.hasValue() ? new Set(this.originIds.value()) : null;
    const all = this.all() ?? [];
    const fromOrigin = this.origin() ? all.filter((row) => ids?.has(row.id)) : all;
    const filtered = applyTransactionFilter(fromOrigin, this.filter());
    const visible = filterTransactions(filtered, this.query(), LABELS);
    return sortTransactions(visible, this.sort(), LABELS);
  });

  /** Cuántas filas se pintan; vuelve al principio al cambiar los filtros, la búsqueda o el orden. */
  private readonly limit = linkedSignal<readonly TransactionRow[], number>({
    source: () => this.matching(),
    computation: () => this.pageSize(),
  });

  protected readonly rows = computed(() =>
    this.matching()
      .slice(0, this.limit())
      .map((row) => ({
        ...row,
        linkTexts: linkDescriptions(row, LINK_LABELS),
      })),
  );

  /** Movimientos que cumplen los filtros pero aún no se han pintado. */
  protected readonly remaining = computed(() => this.matching().length - this.rows().length);

  protected readonly filtering = computed(
    () => this.linkedRow() !== null || this.origin() !== null || isFiltering(this.filter()),
  );

  /** «40» o, con filtros o búsqueda, «12 de 40». */
  protected readonly count = computed(() =>
    this.query() || this.filtering()
      ? `${this.matching().length} ${t.of} ${this.total()}`
      : String(this.total()),
  );

  /** Aplica los filtros elegidos y anuncia cuántos movimientos quedan. */
  protected applyFilter(filter: TransactionFilter): void {
    this.filter.set(filter);
    void this.announcer.announce(`${t.shown} ${this.matching().length}`);
    // En móvil los filtros se pliegan para ver el resultado; el foco vuelve a su botón.
    if (this.compact() && this.filtersOpen()) {
      this.filtersOpen.set(false);
      this.filtersToggle()?.nativeElement.focus();
    }
  }

  /** Deja de acotar al total del resumen y anuncia cuántos movimientos quedan. */
  protected removeOrigin(): void {
    this.origin.set(null);
    void this.announcer.announce(`${t.origin.removed} ${this.matching().length}`);
  }

  /** Enseña solo el movimiento y los vinculados con él, y anuncia cuántos son. */
  protected showLinked(row: TransactionRow): void {
    this.linkedTo.set(row.id);
    void this.announcer.announce(`${t.links.shown} ${this.matching().length}`);
    this.focusLinkButton(row.id);
  }

  /** Vuelve a la lista de antes; el foco, al botón del movimiento del que se partió. */
  protected removeLinked(): void {
    const id = this.linkedTo();
    this.linkedTo.set(null);
    void this.announcer.announce(`${t.links.removed} ${this.matching().length}`);
    if (id !== null) this.focusLinkButton(id);
  }

  /** Al rehacer la lista el navegador puede quitarle el foco al botón: se le devuelve. */
  private focusLinkButton(id: number): void {
    afterNextRender(
      () => this.host.querySelector<HTMLElement>(`button.linked[data-id="${id}"]`)?.focus(),
      { injector: this.injector },
    );
  }

  /** Añade un movimiento a mano en la cuenta elegida (ADR-0045); la lista se recarga sola. */
  protected add(): void {
    const account = this.accounts.account();
    if (!account) return;
    const fullScreen = this.compact();
    this.dialog
      .open<TransactionCreateDialog, TransactionCreateData, boolean>(TransactionCreateDialog, {
        data: {
          account,
          categories: this.categories.hasValue() ? this.categories.value() : [],
          today: this.today(),
          fullScreen,
        },
        ...(fullScreen
          ? {
              width: '100vw',
              maxWidth: '100vw',
              height: '100dvh',
              maxHeight: '100dvh',
              panelClass: 'full-screen-dialog',
            }
          : { width: '520px', maxWidth: 'calc(100vw - 32px)' }),
        autoFocus: 'first-tabbable',
      })
      .afterClosed()
      .subscribe((saved) => {
        if (saved) void this.announcer.announce(t.create.saved);
      });
  }

  /** Abre el movimiento para editarlo o borrarlo; la lista se recarga sola. */
  protected edit(row: TransactionRow): void {
    this.dialog
      .open<TransactionEditDialog, TransactionEditData, TransactionEditResult>(
        TransactionEditDialog,
        {
          data: {
            row,
            categories: this.categories.hasValue() ? this.categories.value() : [],
          },
          width: '560px',
          maxWidth: 'calc(100vw - 32px)',
          autoFocus: 'first-tabbable',
        },
      )
      .afterClosed()
      .subscribe((result) => {
        if (result === 'guardado') void this.announcer.announce(t.edit.saved);
        if (result !== 'borrado') return;
        void this.announcer.announce(t.remove.done);
        // Su fila desaparece y con ella el botón que tenía el foco.
        (this.addButton()?.nativeElement as HTMLElement | undefined)?.focus();
      });
  }

  /** Abre el movimiento para dividirlo en submovimientos (ADR-0019). */
  protected split(row: TransactionRow): void {
    this.dialog
      .open<TransactionSplitDialog, TransactionSplitData, boolean>(TransactionSplitDialog, {
        data: {
          row,
          categories: this.categories.hasValue() ? this.categories.value() : [],
        },
        width: '760px',
        maxWidth: 'calc(100vw - 32px)',
        autoFocus: 'first-tabbable',
      })
      .afterClosed()
      .subscribe((saved) => {
        if (saved) void this.announcer.announce(t.splits.saved);
      });
  }

  /** Abre el gasto para vincularle los ingresos que lo devuelven (ADR-0021). */
  protected refund(row: TransactionRow): void {
    this.dialog
      .open<TransactionRefundDialog, TransactionRefundData, boolean>(TransactionRefundDialog, {
        data: { row },
        width: '720px',
        maxWidth: 'calc(100vw - 32px)',
        autoFocus: 'first-tabbable',
      })
      .afterClosed()
      .subscribe((saved) => {
        if (saved) void this.announcer.announce(t.refunds.saved);
      });
  }

  /** «Principal › Subcategoría» entero, para el título de la celda que lo recorta. */
  protected place(where: Pick<TransactionRow, 'categoryName' | 'subcategoryName'>): string {
    if (where.categoryName === null) return TEXTS.dashboard.uncategorized;
    return [where.categoryName, where.subcategoryName].filter(Boolean).join(' › ');
  }

  protected showMore(): void {
    this.limit.update((limit) => limit + this.pageSize());
  }

  protected sortBy(key: TransactionSortKey): void {
    this.sort.update((current) => nextSort(current, key));
  }

  /** En móvil el orden se elige en un desplegable; se conserva la dirección. */
  protected sortByKey(key: string): void {
    const column = this.columns().find((candidate) => candidate.key === key);
    if (column) this.sort.update(({ direction }) => ({ key: column.key, direction }));
  }

  protected flipDirection(): void {
    this.sort.update(({ key, direction }) => ({
      key,
      direction: direction === 'asc' ? 'desc' : 'asc',
    }));
  }

  protected dropColumn({ previousIndex, currentIndex }: CdkDragDrop<unknown>): void {
    this.moveColumn(previousIndex, currentIndex);
  }

  /** Alternativa de teclado al arrastre: Alt + flecha desplaza la columna una posición. */
  protected shiftColumn(index: number, delta: -1 | 1, event: Event): void {
    event.preventDefault();
    const moved = this.moveColumn(index, index + delta);
    if (!moved) return;
    void this.announcer.announce(
      `${moved.label}: ${t.columnPosition} ${index + delta + 1} ${t.of} ${this.columns().length}`,
    );
    // Al recolocar la cabecera en el DOM el navegador le quita el foco.
    const button = event.currentTarget;
    afterNextRender(
      () => {
        if (button instanceof HTMLElement) button.focus();
      },
      { injector: this.injector },
    );
  }

  /**
   * Arrastrar el borde derecho de la columna `index`: lo que gana una lo pierde la de al lado
   * (ADR-0036). Mientras dura, el arrastre de la cabecera para reordenar no empieza.
   */
  protected startResize(event: PointerEvent, index: number): void {
    const pair = this.borderPair(index);
    if (!pair || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const handle = event.currentTarget as HTMLElement;
    const start = this.measure();
    const x0 = event.clientX;
    handle.setPointerCapture(event.pointerId);
    this.resizing.set(true);
    const move = (moved: PointerEvent) =>
      this.setWidths({
        ...this.widths(),
        ...moveBorder(start, pair.left, pair.right, moved.clientX - x0),
      });
    const end = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
      this.resizing.set(false);
      this.saveWidths();
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  }

  /** Alternativa de teclado: las flechas mueven el borde 16 px. */
  protected nudgeBorder(index: number, dx: number, event: Event): void {
    const pair = this.borderPair(index);
    if (!pair) return;
    event.preventDefault();
    this.setWidths({
      ...this.widths(),
      ...moveBorder(this.measure(), pair.left, pair.right, dx),
    });
    this.saveWidths();
  }

  /** Doble clic o Inicio en un borde: todas las columnas vuelven a su ancho de siempre. */
  protected resetWidths(event: Event): void {
    event.preventDefault();
    this.setWidths({});
    this.saveWidths();
    void this.announcer.announce(t.widthsReset);
  }

  private setWidths(widths: ColumnWidths): void {
    this.widths.set(widths);
    this.applyWidths(widths);
  }

  /**
   * Los anchos como variables que lee la hoja de estilos; sin ellas, cada columna tiene su ancho
   * de siempre. Se aplican al momento: la siguiente pulsación de una flecha ya mide los nuevos.
   */
  private applyWidths(widths: ColumnWidths): void {
    for (const key of RESIZABLE_KEYS) {
      const width = widths[key];
      if (width === undefined) this.host.style.removeProperty(`--col-${key}-width`);
      else this.host.style.setProperty(`--col-${key}-width`, `${width}px`);
    }
  }

  private borderPair(index: number) {
    const columns = this.columns();
    const left = columns[index]?.key;
    const right = columns[index + 1]?.key;
    return left && right ? { left, right } : undefined;
  }

  /** El ancho en pantalla de cada columna de la cabecera. */
  private measure(): MeasuredWidths {
    const row = this.headerRow()?.nativeElement as HTMLElement | undefined;
    const widths: Partial<Record<TransactionSortKey, number>> = {};
    for (const cell of row?.querySelectorAll<HTMLElement>('th[data-key]') ?? []) {
      const key = cell.dataset['key'] as TransactionSortKey;
      widths[key] = Math.round(cell.getBoundingClientRect().width);
    }
    return widths;
  }

  private readWidths(): ColumnWidths {
    try {
      const stored = this.host.ownerDocument.defaultView?.localStorage.getItem(WIDTHS_STORAGE_KEY);
      return stored ? parseWidths(JSON.parse(stored)) : {};
    } catch {
      // Almacenamiento bloqueado o con algo que no es JSON: los anchos de siempre.
      return {};
    }
  }

  private saveWidths(): void {
    try {
      const storage = this.host.ownerDocument.defaultView?.localStorage;
      const widths = this.widths();
      if (Object.keys(widths).length === 0) storage?.removeItem(WIDTHS_STORAGE_KEY);
      else storage?.setItem(WIDTHS_STORAGE_KEY, JSON.stringify(widths));
    } catch {
      // Almacenamiento bloqueado: los anchos valen hasta recargar.
    }
  }

  private moveColumn(from: number, to: number): Column | undefined {
    const columns = [...this.columns()];
    if (from === to || to < 0 || to >= columns.length) return undefined;
    moveItemInArray(columns, from, to);
    this.columns.set(columns);
    return columns[to];
  }

  protected ariaSort(key: TransactionSortKey): 'ascending' | 'descending' | 'none' {
    const { key: active, direction } = this.sort();
    if (active !== key) return 'none';
    return direction === 'asc' ? 'ascending' : 'descending';
  }

  protected sortIcon(key: TransactionSortKey): string {
    const { key: active, direction } = this.sort();
    if (active !== key) return 'swap_vert';
    return direction === 'asc' ? 'arrow_upward' : 'arrow_downward';
  }
}
