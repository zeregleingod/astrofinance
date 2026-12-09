import {
  Component,
  ElementRef,
  afterNextRender,
  computed,
  inject,
  input,
  output,
  resource,
  signal,
  viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { formatCents } from '@domain/money/format-cents';
import { addDays, daysBetween } from '@domain/recurring/calendar';
import {
  rankCandidates,
  type InstallmentDue,
  type PaymentCandidate,
} from '@domain/recurring/installment-match';
import { DbService } from '@services/db/db-service';
import { CentsPipe } from '@ui/format/cents-pipe';
import { TEXTS } from '@ui/texts';
import { fill } from '@ui/format/fill-text';
import { dayMonth } from './fixed-format';

/** Días antes y después de la cuota en los que se busca; 0 = cualquier fecha. */
export type SearchRange = 7 | 31 | 0;

let nextId = 0;

/**
 * La búsqueda a mano del movimiento de una cuota vencida (ADR-0041): por concepto, por fechas
 * cerca de la cuota y, si se quiere, solo del importe de la cuota. Los cargos que ya pagan otra
 * cosa se enseñan, apagados, con lo que pagan.
 */
@Component({
  selector: 'app-installment-search',
  imports: [
    CentsPipe,
    MatButtonModule,
    MatButtonToggleModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatInputModule,
  ],
  templateUrl: './installment-search.html',
  styleUrl: './installment-search.scss',
})
export class InstallmentSearch {
  protected readonly t = TEXTS.fixedPayments.loanForm;
  private readonly db = inject(DbService);
  protected readonly radioName = `installment-search-${nextId++}`;

  readonly due = input.required<InstallmentDue>();
  readonly total = input.required<number>();
  readonly cents = input.required<number>();
  readonly accountId = input.required<number>();
  readonly loanId = input<number | null>(null);
  /** El rango de partida: más amplio si el movimiento no se encontró a pocos días. */
  readonly initialRange = input<SearchRange>(7);
  /** Los movimientos que ya pagan otra cuota de esta financiación, con su número. */
  readonly linked = input<ReadonlyMap<number, number>>(new Map());

  readonly link = output<PaymentCandidate>();
  readonly offBook = output();
  readonly pending = output();
  readonly closed = output();

  protected readonly query = signal('');
  private readonly chosenRange = signal<SearchRange | null>(null);
  protected readonly range = computed(() => this.chosenRange() ?? this.initialRange());
  protected readonly onlyAmount = signal(true);
  protected readonly picked = signal<number | null>(null);

  private readonly queryInput = viewChild<ElementRef<HTMLInputElement>>('queryInput');

  constructor() {
    afterNextRender(() => this.queryInput()?.nativeElement.focus());
  }

  protected readonly regionLabel = computed(() =>
    fill(this.t.searchRegion, { n: this.due().number }),
  );
  protected readonly onlyLabel = computed(() =>
    fill(this.t.onlyAmount, { amount: formatCents(this.cents()) }),
  );
  protected readonly noResults = computed(() =>
    fill(this.t.noResults, { amount: formatCents(this.cents()) }),
  );

  private readonly found = resource({
    params: () => {
      const date = this.due().dueDate;
      const days = this.range();
      return {
        accountId: this.accountId(),
        loanId: this.loanId(),
        from: days === 0 ? null : addDays(date, -days),
        to: days === 0 ? null : addDays(date, days),
        cents: this.onlyAmount() ? this.cents() : null,
        query: this.query(),
      };
    },
    loader: ({ params, abortSignal }) => this.db.paymentCandidates(params, abortSignal),
  });

  protected readonly loading = computed(() => this.found.isLoading());

  protected readonly items = computed(() => {
    const due = this.due();
    const list = this.found.hasValue() ? this.found.value() : [];
    const linked = this.linked();
    return rankCandidates(list, due.dueDate, this.cents()).map((candidate) => {
      const diff = daysBetween(due.dueDate, candidate.date);
      const here = linked.get(candidate.id);
      const takenBy = candidate.takenBy;
      let taken: string | null = null;
      if (here !== undefined && here !== due.number) {
        taken = fill(this.t.takenHere, { n: here, total: this.total() });
      } else if (takenBy?.kind === 'loan') {
        taken = fill(this.t.takenLoan, {
          name: takenBy.name,
          n: takenBy.number,
          total: takenBy.total,
        });
      } else if (takenBy?.kind === 'series') {
        taken = fill(this.t.takenSeries, { name: takenBy.name });
      }
      return {
        candidate,
        date: dayMonth(candidate.date),
        diff:
          diff === 0
            ? this.t.sameDay
            : fill(diff > 0 ? this.t.daysAfter : this.t.daysBefore, { n: Math.abs(diff) }),
        exact: candidate.cents === this.cents(),
        taken,
      };
    });
  });

  protected setRange(value: SearchRange): void {
    this.chosenRange.set(value);
    this.picked.set(null);
  }

  protected setQuery(value: string): void {
    this.query.set(value);
    this.picked.set(null);
  }

  protected setOnlyAmount(value: boolean): void {
    this.onlyAmount.set(value);
    this.picked.set(null);
  }

  protected confirm(): void {
    const id = this.picked();
    const item = this.items().find((i) => i.candidate.id === id && i.taken === null);
    if (item) this.link.emit(item.candidate);
  }
}
