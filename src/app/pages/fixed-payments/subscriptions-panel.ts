import { Component, computed, inject, input, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { formatCents } from '@domain/money/format-cents';
import { addMonths } from '@domain/recurring/calendar';
import {
  chargesByMonth,
  type FixedPayment,
  type FixedPaymentGroups,
  type FixedPaymentRow,
} from '@domain/recurring/fixed-payments';
import { DbService } from '@services/db/db-service';
import { BarChart } from '@ui/charts/bar-chart';
import { SERIES_TONES, type ChartColor } from '@ui/charts/chart-color';
import { ChartTable, type ChartTableRow } from '@ui/charts/chart-table';
import type { ChartTooltip } from '@ui/charts/chart-tooltip';
import type { ChartSeries } from '@ui/charts/line-chart';
import { PriceChart } from '@ui/charts/price-chart';
import { Swatch } from '@ui/charts/swatch';
import { CentsPipe } from '@ui/format/cents-pipe';
import { TEXTS } from '@ui/texts';
import {
  dayMonth,
  dayMonthYear,
  monthName,
  monthTitle,
  monthYear,
  percent,
  shortDate,
  soon,
} from './fixed-format';
import { fill } from '@ui/format/fill-text';

/** Qué se suma en el gráfico: solo las suscripciones o también los recibos. */
export type MonthlyScope = 'subs' | 'all';

const OTHER: ChartColor = 'other';
/** Cobros de la tabla del detalle. */
const LAST_CHARGES = 8;

interface Row {
  readonly payment: FixedPayment;
  readonly id: string;
  readonly amountCents: number | null;
  readonly per: string;
  readonly meta: string;
  readonly change: { readonly up: boolean; readonly cents: number } | null;
  readonly next: string;
  readonly soon: string | null;
}

/**
 * La pestaña de suscripciones (ADR-0040): los cambios de precio del año, las sugerencias, lo
 * pagado cada mes y la lista de suscripciones y recibos, con el historial de precio de cada uno.
 */
@Component({
  selector: 'app-subscriptions-panel',
  imports: [
    BarChart,
    CentsPipe,
    ChartTable,
    MatButtonModule,
    MatButtonToggleModule,
    MatIconModule,
    PriceChart,
    Swatch,
  ],
  templateUrl: './subscriptions-panel.html',
  styleUrl: './subscriptions-panel.scss',
})
export class SubscriptionsPanel {
  protected readonly texts = TEXTS;
  private readonly db = inject(DbService);

  readonly groups = input.required<FixedPaymentGroups>();
  readonly today = input.required<string>();

  protected readonly scope = signal<MonthlyScope>('subs');
  protected readonly open = signal<ReadonlySet<number>>(new Set());
  /** Lo que se acaba de responder a una sugerencia, para decirlo. */
  protected readonly answered = signal('');
  protected readonly busy = signal(false);

  protected readonly year = computed(() => Number(this.today().slice(0, 4)));
  protected readonly months = computed(() => [...TEXTS.period.monthsShort]);
  protected readonly recentSince = computed(() => addMonths(this.today(), -13));

  protected readonly empty = computed(() => {
    const g = this.groups();
    return !g.subscriptions.length && !g.bills.length && !g.suggestions.length && !g.ended.length;
  });

  /** El color de cada suscripción, por orden de alta: el mismo aunque cambie la lista. */
  private readonly colors = computed(() => {
    const g = this.groups();
    const ids = [...g.subscriptions, ...g.ended]
      .filter((p) => p.row.kind === 'suscripcion')
      .map((p) => p.row.id)
      .sort((a, b) => a - b);
    return new Map(ids.map((id, i) => [id, SERIES_TONES[i] ?? OTHER] as const));
  });

  protected readonly changes = computed(() =>
    this.groups().changesThisYear.map((p) => {
      const change = p.lastChange;
      if (!change) return null;
      const delta = change.toCents - change.fromCents;
      const when = p.row.frequency === 'mensual' ? monthName(change.date) : monthYear(change.date);
      return {
        id: p.row.id,
        name: p.row.name,
        from: change.fromCents,
        to: change.toCents,
        up: delta > 0,
        delta: Math.abs(delta),
        share: percent(Math.abs(delta) / change.fromCents),
        since: fill(TEXTS.fixedPayments.since, { date: when }),
      };
    }),
  );

  protected readonly changesTitle = computed(() =>
    fill(TEXTS.fixedPayments.changesTitle, { year: this.year() }),
  );

  protected readonly suggestions = computed(() =>
    this.groups().suggestions.map((p) => {
      const t = TEXTS.fixedPayments;
      const values = {
        name: p.row.name,
        amount: formatCents(p.currentCents ?? 0),
        frequency: t.frequency[p.row.frequency].toLowerCase(),
        since: p.since ? monthYear(p.since) : '',
        last: p.lastCharge ? dayMonthYear(p.lastCharge.date) : '',
      };
      return {
        id: p.row.id,
        name: p.row.name,
        text: fill(p.lastCharge ? t.suggestText : t.suggestTextNoCharges, values),
      };
    }),
  );

  protected readonly series = computed((): ChartSeries[] => {
    const g = this.groups();
    const year = this.year();
    const colors = this.colors();
    const t = TEXTS.fixedPayments;
    const subs = [...g.subscriptions, ...g.ended].filter((p) => p.row.kind === 'suscripcion');
    const own = subs.filter((p) => colors.get(p.row.id) !== OTHER);
    const folded = subs.filter((p) => colors.get(p.row.id) === OTHER);
    const others = this.scope() === 'all' ? [...folded, ...g.bills] : folded;
    const series: ChartSeries[] = own
      .sort((a, b) => a.row.id - b.row.id)
      .map((p) => ({
        key: String(p.row.id),
        name: p.row.status === 'finalizada' ? `${p.row.name} ${t.endedTag}` : p.row.name,
        color: colors.get(p.row.id) ?? OTHER,
        values: chargesByMonth(p.row, year),
      }));
    if (others.length) {
      const values = Array.from({ length: 12 }, (_, i) =>
        others.reduce((sum, p) => sum + (chargesByMonth(p.row, year)[i] ?? 0), 0),
      );
      series.push({ key: 'other', name: t.otherBills, color: OTHER, values });
    }
    return series.filter((s) => s.values.some((v) => (v ?? 0) > 0));
  });

  private readonly totals = computed(() =>
    Array.from({ length: 12 }, (_, i) =>
      this.series().reduce((sum, s) => sum + (s.values[i] ?? 0), 0),
    ),
  );

  protected readonly subtitle = computed(() =>
    fill(
      this.scope() === 'all'
        ? TEXTS.fixedPayments.monthlySubtitleAll
        : TEXTS.fixedPayments.monthlySubtitleSubs,
      { year: this.year() },
    ),
  );

  protected readonly chartLabel = computed(() =>
    fill(TEXTS.fixedPayments.monthlyChart, { year: this.year() }),
  );

  protected readonly tooltip = computed(() => {
    const series = this.series();
    const totals = this.totals();
    const year = this.year();
    return (month: number): ChartTooltip => ({
      title: monthTitle(month, year),
      rows: series
        .filter((s) => (s.values[month] ?? 0) > 0)
        .sort((a, b) => (b.values[month] ?? 0) - (a.values[month] ?? 0))
        .map((s) => ({
          label: s.name,
          value: formatCents(s.values[month] ?? 0),
          color: s.color,
        })),
      footer: [{ label: TEXTS.charts.total, value: formatCents(totals[month] ?? 0) }],
    });
  });

  protected readonly tableRows = computed((): ChartTableRow[] => {
    const rows = this.series().map((s) => ({
      key: s.key,
      name: s.name,
      values: s.values.map((v) => (v ? v : null)),
      total: s.values.reduce<number>((a, b) => a + (b ?? 0), 0),
    }));
    const totals = this.totals();
    rows.push({
      key: 'total',
      name: TEXTS.charts.total,
      values: totals.map((v) => (v ? v : null)),
      total: totals.reduce((a, b) => a + b, 0),
    });
    return rows;
  });

  protected readonly lists = computed(() => {
    const g = this.groups();
    const t = TEXTS.fixedPayments;
    return [
      { key: 'subs', title: t.subscriptions, items: g.subscriptions },
      { key: 'bills', title: t.bills, items: g.bills },
    ]
      .filter((list) => list.items.length > 0)
      .map((list) => ({
        ...list,
        average: fill(t.groupAverage, {
          amount: formatCents(list.items.reduce((sum, p) => sum + p.perMonthCents, 0)),
        }),
        rows: list.items.map((p) => this.row(p)),
      }));
  });

  protected readonly ended = computed(() =>
    this.groups().ended.map((p) => ({
      id: p.row.id,
      name: p.row.name,
      detail: [
        TEXTS.fixedPayments.frequency[p.row.frequency],
        p.currentCents === null ? null : formatCents(p.currentCents),
      ]
        .filter((part) => part !== null)
        .join(' · '),
      last: p.lastCharge
        ? fill(TEXTS.fixedPayments.lastCharge, { date: dayMonthYear(p.lastCharge.date) })
        : '',
      year: p.yearCents
        ? fill(TEXTS.fixedPayments.paidInYear, {
            amount: formatCents(p.yearCents),
            year: this.year(),
          })
        : '',
    })),
  );

  protected readonly endedTitle = computed(() =>
    fill(TEXTS.fixedPayments.ended, { n: this.groups().ended.length }),
  );

  protected readonly inYear = computed(() =>
    fill(TEXTS.fixedPayments.inYear, { year: this.year() }),
  );

  /** Los últimos cobros, del más reciente al más antiguo, con lo que cambió cada uno. */
  protected lastCharges(payment: FixedPayment) {
    const charges = payment.row.charges;
    return charges
      .map((charge, i) => {
        const before = charges[i - 1];
        return { ...charge, delta: before ? charge.cents - before.cents : 0, key: `${i}` };
      })
      .slice(-LAST_CHARGES)
      .reverse()
      .map((c) => ({ ...c, date: dayMonthYear(c.date) }));
  }

  protected isOpen(id: number): boolean {
    return this.open().has(id);
  }

  protected toggle(id: number): void {
    this.open.update((open) => {
      const next = new Set(open);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  protected async answer(id: number, name: string, accept: boolean): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      await this.db.resolveSuggestion({ id, accept });
      const t = TEXTS.fixedPayments;
      this.answered.set(fill(accept ? t.suggestAccepted : t.suggestRejected, { name }));
    } finally {
      this.busy.set(false);
    }
  }

  private row(p: FixedPayment): Row {
    const t = TEXTS.fixedPayments;
    const today = this.today();
    const when =
      p.row.frequency === 'mensual' || p.row.frequency === 'semanal'
        ? p.lastCharge || p.next
          ? fill(t.dayOfMonth, { day: Number((p.lastCharge?.date ?? p.next ?? '').slice(8, 10)) })
          : ''
        : p.next
          ? fill(t.every, { date: dayMonth(p.next) })
          : '';
    const meta = [
      t.frequency[p.row.frequency],
      when,
      p.since ? fill(t.since, { date: monthYear(p.since) }) : '',
    ]
      .filter(Boolean)
      .join(' · ');
    const change = p.recentChange;
    return {
      payment: p,
      id: `fixed-payment-${p.row.id}`,
      amountCents: p.currentCents,
      per: t.per[p.row.frequency],
      meta,
      change: change
        ? {
            up: change.toCents > change.fromCents,
            cents: Math.abs(change.toCents - change.fromCents),
          }
        : null,
      next: p.next ? shortDate(p.next, today) : t.noNextCharge,
      soon: p.next ? soon(p.next, today) : null,
    };
  }

  protected color(id: number): ChartColor {
    return this.colors().get(id) ?? OTHER;
  }

  /** La serie por la que pasa el ratón o el foco (leyenda, fila o tarjeta). */
  private readonly hovered = signal<string | null>(null);

  /** La serie que el gráfico resalta: solo si está en él. */
  protected readonly highlight = computed(() => {
    const key = this.hovered();
    return this.series().some((s) => s.key === key) ? key : null;
  });

  protected hover(key: string | null): void {
    this.hovered.set(key);
  }

  /**
   * La serie del gráfico en la que va un pago: la suya si tiene color propio; si no, «Otros» (las
   * suscripciones que no caben y, con «Todos los pagos», los recibos).
   */
  protected seriesOf(row: FixedPaymentRow): string | null {
    const own = this.colors().get(row.id);
    if (own !== undefined && own !== OTHER) return String(row.id);
    return row.kind === 'suscripcion' || this.scope() === 'all' ? 'other' : null;
  }
}
