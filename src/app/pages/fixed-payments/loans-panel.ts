import { Component, computed, inject, input, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { formatCents } from '@domain/money/format-cents';
import { loanTimeline, type Loan, type LoanGroups } from '@domain/recurring/loans';
import { BarChart, type BarGroup, type BarLabel } from '@ui/charts/bar-chart';
import { SERIES_TONES, toneClass, type ChartColor } from '@ui/charts/chart-color';
import { ChartTable, type ChartTableRow } from '@ui/charts/chart-table';
import type { ChartTooltip, TooltipRow } from '@ui/charts/chart-tooltip';
import type { ChartSeries } from '@ui/charts/line-chart';
import { Swatch } from '@ui/charts/swatch';
import { CentsPipe } from '@ui/format/cents-pipe';
import { AccountSelection } from '@services/accounts/account-selection';
import { DbService } from '@services/db/db-service';
import { ConfirmDialog, type ConfirmDialogData } from '@ui/confirm-dialog/confirm-dialog';
import { TEXTS } from '@ui/texts';
import { fill } from '@ui/format/fill-text';
import { dayMonthYear, monthTitle, monthYear, percent, soon, timeLeft } from './fixed-format';
import { LoanDialog, type LoanDialogData } from './loan-dialog';

/** Cuánto se enseña de cada cuota: entera o solo lo que te toca. */
export type LoanShare = 'all' | 'mine';

/** Meses de la línea de tiempo: el año de hoy y el siguiente. */
const TIMELINE_MONTHS = 24;
/** Con más cuotas que estas, una barra en vez de un cuadrado por cuota. */
const MAX_GRID = 36;
/** Una bajada de la cuota menor que esta (céntimos) no se rotula. */
const MIN_DROP = 100;

/**
 * La pestaña de financiaciones (ADR-0040): cómo baja la cuota mensual a medida que terminan, y
 * una tarjeta por financiación con lo pagado, lo pendiente, cuándo termina y su cuadro de cuotas.
 */
@Component({
  selector: 'app-loans-panel',
  imports: [
    BarChart,
    CentsPipe,
    ChartTable,
    MatButtonModule,
    MatButtonToggleModule,
    MatIconModule,
    MatMenuModule,
    Swatch,
  ],
  templateUrl: './loans-panel.html',
  styleUrl: './loans-panel.scss',
})
export class LoansPanel {
  protected readonly texts = TEXTS;
  protected readonly toneClass = toneClass;

  readonly groups = input.required<LoanGroups>();
  readonly today = input.required<string>();
  /** La cuenta seleccionada: las nuevas se pagan desde ella. */
  readonly accountId = input.required<number>();

  private readonly dialog = inject(MatDialog);
  private readonly db = inject(DbService);
  private readonly accountList = inject(AccountSelection);
  protected readonly form = TEXTS.fixedPayments.loanForm;

  protected readonly share = signal<LoanShare>('all');

  protected readonly empty = computed(
    () => !this.groups().active.length && !this.groups().ended.length,
  );

  /** Si alguna se comparte: si no, «mi parte» sería lo mismo que el total. */
  protected readonly shared = computed(() =>
    [...this.groups().active, ...this.groups().ended].some((l) => l.row.sharedCents !== null),
  );

  /** El color de cada financiación, por orden de alta. */
  private readonly colors = computed(() => {
    const ids = [...this.groups().active, ...this.groups().ended]
      .map((l) => l.row.id)
      .sort((a, b) => a - b);
    return new Map(ids.map((id, i) => [id, SERIES_TONES[i] ?? 'other'] as const));
  });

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

  protected color(loan: Loan): ChartColor {
    return this.colors().get(loan.row.id) ?? 'other';
  }

  private readonly timeline = computed(() => {
    const g = this.groups();
    // La que termina más tarde, abajo: las que terminan antes se van quitando por arriba.
    const loans = [...g.active, ...g.ended].sort((a, b) => b.endDate.localeCompare(a.endDate));
    return loanTimeline(loans, `${this.today().slice(0, 4)}-01`, TIMELINE_MONTHS);
  });

  protected readonly months = computed(() =>
    this.timeline().periods.map((p) => TEXTS.period.monthsShort[Number(p.slice(5)) - 1] ?? ''),
  );

  protected readonly yearGroups = computed((): BarGroup[] =>
    this.timeline()
      .periods.map((p, i) => ({ start: i, label: p.slice(0, 4), first: p.endsWith('-01') }))
      .filter((g) => g.first || g.start === 0)
      .map(({ start, label }) => ({ start, label })),
  );

  protected readonly series = computed((): ChartSeries[] => {
    const mine = this.share() === 'mine';
    return this.timeline().rows.map((r) => ({
      key: String(r.loan.row.id),
      name: r.loan.row.name,
      color: this.color(r.loan),
      values: r.cells.map((c) => (c ? (mine ? c.mineCents : c.cents) : null)),
    }));
  });

  private readonly totals = computed(() =>
    this.timeline().periods.map((_, i) =>
      this.series().reduce((sum, s) => sum + (s.values[i] ?? 0), 0),
    ),
  );

  protected readonly pending = computed(() => {
    const rows = this.timeline().rows;
    return (key: string, month: number) =>
      rows.find((r) => String(r.loan.row.id) === key)?.cells[month]?.paid === false;
  });

  /** Lo que baja la cuota en los meses en que termina alguna. */
  protected readonly drops = computed((): BarLabel[] => {
    const totals = this.totals();
    return totals.flatMap((total, i) => {
      const before = totals[i - 1];
      const drop = before === undefined ? 0 : before - total;
      return drop >= MIN_DROP && total >= 0 ? [{ month: i, text: `−${formatCents(drop)}` }] : [];
    });
  });

  private readonly range = computed(() => {
    const periods = this.timeline().periods;
    return {
      from: monthYear(`${periods[0] ?? ''}-01`),
      to: monthYear(`${periods.at(-1) ?? ''}-01`),
    };
  });

  protected readonly subtitle = computed(() =>
    fill(TEXTS.fixedPayments.timelineSubtitle, this.range()),
  );

  protected readonly chartLabel = computed(() => {
    const label = fill(TEXTS.fixedPayments.timelineChart, this.range());
    return this.share() === 'mine' ? `${label} · ${TEXTS.fixedPayments.shareMine}` : label;
  });

  protected readonly tooltip = computed(() => {
    const rows = this.timeline().rows;
    const periods = this.timeline().periods;
    const totals = this.totals();
    const mine = this.share() === 'mine';
    const t = TEXTS.fixedPayments;
    return (month: number): ChartTooltip => {
      const period = periods[month] ?? '';
      const lines: TooltipRow[] = rows.flatMap((r) => {
        const cell = r.cells[month];
        if (!cell) return [];
        const number = fill(t.installment, { n: cell.number, total: r.loan.row.installmentsTotal });
        return [
          {
            label: `${r.loan.row.name} · ${number}${cell.paid ? '' : ` (${t.unpaid})`}`,
            value: formatCents(mine ? cell.mineCents : cell.cents),
            color: this.color(r.loan),
          },
        ];
      });
      return {
        title: monthTitle(Number(period.slice(5)) - 1, period.slice(0, 4)),
        rows: lines,
        footer: [{ label: t.totalMonth, value: formatCents(totals[month] ?? 0) }],
      };
    };
  });

  protected readonly tableMonths = computed(() =>
    this.timeline().periods.map(
      (p) => `${TEXTS.period.monthsShort[Number(p.slice(5)) - 1] ?? ''} ${p.slice(2, 4)}`,
    ),
  );

  protected readonly tableRows = computed((): ChartTableRow[] => {
    const rows = this.series().map((s) => ({
      key: s.key,
      name: s.name,
      values: s.values,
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

  protected readonly cards = computed(() => {
    const today = this.today();
    const t = TEXTS.fixedPayments;
    return this.groups().active.map((loan) => {
      const pendingCount = loan.row.installmentsTotal - loan.paidCount;
      const next = loan.next;
      const quota = next?.cents ?? loan.row.installmentCents;
      const sharedCents = loan.row.sharedCents;
      return {
        loan,
        id: `loan-${loan.row.id}`,
        key: String(loan.row.id),
        color: this.color(loan),
        kind: t.kind[loan.row.kind],
        quota,
        shared:
          sharedCents !== null && loan.row.sharedWith
            ? fill(t.sharedLine, {
                mine: formatCents(Math.max(quota - sharedCents, 0)),
                person: loan.row.sharedWith,
                other: formatCents(Math.min(sharedCents, quota)),
              })
            : null,
        grid: loan.row.installmentsTotal <= MAX_GRID,
        progress: `${((loan.paidCount / loan.row.installmentsTotal) * 100).toFixed(2)}%`,
        paidOf: fill(t.paidOf, { paid: loan.paidCount, total: loan.row.installmentsTotal }),
        share: percent(loan.paidCount / loan.row.installmentsTotal),
        pendingCount:
          pendingCount === 1 ? t.installmentsOne : fill(t.installmentsMany, { n: pendingCount }),
        ends: monthYear(loan.endDate),
        left: timeLeft(today, loan.endDate),
        next: next
          ? fill(t.next, {
              n: next.number,
              date: dayMonthYear(next.dueDate),
              amount: formatCents(next.cents),
            })
          : '',
        soon: next ? soon(next.dueDate, today) : null,
        schedule: loan.schedule.map((i) => ({
          number: i.number,
          date: dayMonthYear(i.dueDate),
          cents: i.cents,
          status: i.paid ? 'paid' : i.number === next?.number ? 'next' : 'pending',
        })),
        caption: fill(t.scheduleCaption, { name: loan.row.name }),
      };
    });
  });

  protected readonly ended = computed(() =>
    this.groups().ended.map((loan) => ({
      id: loan.row.id,
      cancelled: loan.row.status === 'cancelado',
      color: this.color(loan),
      name: loan.row.name,
      detail: `${loan.paidCount}/${loan.row.installmentsTotal} · ${formatCents(loan.paidCents)}`,
      when: fill(TEXTS.fixedPayments.endedOn, { date: monthYear(loan.endDate) }),
    })),
  );

  protected readonly endedTitle = computed(() =>
    fill(TEXTS.fixedPayments.endedLoans, { n: this.groups().ended.length }),
  );

  protected menuLabel(name: string): string {
    return fill(this.form.menu, { name });
  }

  /** Da de alta una financiación (ADR-0041). */
  protected add(): void {
    this.openDialog(null);
  }

  protected async edit(id: number): Promise<void> {
    this.openDialog(await this.db.loanDetail(id));
  }

  private openDialog(detail: LoanDialogData['detail']): void {
    this.dialog.open<LoanDialog, LoanDialogData, boolean>(LoanDialog, {
      data: {
        accountId: this.accountId(),
        accounts: this.accountList.accounts(),
        detail,
        today: this.today(),
      },
      width: '680px',
      maxWidth: 'calc(100vw - 16px)',
      maxHeight: 'calc(100dvh - 16px)',
      autoFocus: 'first-tabbable',
    });
  }

  /** Terminar antes: pasa a «Terminadas», por ejemplo si se amortizó de una vez. */
  protected finish(id: number, name: string): void {
    this.confirm(
      {
        title: fill(this.form.finishQuestion, { name }),
        lines: this.form.finishLines,
        confirm: this.form.finishConfirm,
        cancel: this.form.cancel,
      },
      () => this.db.setLoanStatus(id, 'cancelado'),
    );
  }

  protected reactivate(id: number): void {
    void this.db.setLoanStatus(id, 'activo');
  }

  protected remove(id: number, name: string): void {
    this.confirm(
      {
        title: fill(this.form.deleteQuestion, { name }),
        lines: this.form.deleteLines,
        confirm: this.form.deleteConfirm,
        cancel: this.form.cancel,
      },
      () => this.db.deleteLoan(id),
    );
  }

  private confirm(data: ConfirmDialogData, action: () => Promise<void>): void {
    this.dialog
      .open<ConfirmDialog, ConfirmDialogData, boolean>(ConfirmDialog, {
        data,
        role: 'alertdialog',
        maxWidth: '480px',
      })
      .afterClosed()
      .subscribe((confirmed) => {
        if (confirmed) void action();
      });
  }
}
