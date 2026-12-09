import { Component, computed, inject, input, linkedSignal, resource } from '@angular/core';
import { MatTabsModule } from '@angular/material/tabs';
import { RouterLink } from '@angular/router';
import { formatCents } from '@domain/money/format-cents';
import { groupFixedPayments, type FixedPaymentRow } from '@domain/recurring/fixed-payments';
import { groupLoans, type LoanRow } from '@domain/recurring/loans';
import { AccountSelection } from '@services/accounts/account-selection';
import { DbService } from '@services/db/db-service';
import { TODAY } from '@services/period/today';
import { EmptyState } from '@ui/empty-state/empty-state';
import { TEXTS } from '@ui/texts';
import { fill } from '@ui/format/fill-text';
import { LoansPanel } from './loans-panel';
import { SubscriptionsPanel } from './subscriptions-panel';

/** El valor de `?pestana=` de la pestaña de financiaciones; sin él, suscripciones. */
export const LOANS_TAB = 'financiaciones';

/**
 * Suscripciones y financiaciones (ADR-0040): cuatro cifras que resumen ambas cosas y una pestaña
 * para cada una. La pestaña elegida va en la URL (`?pestana=financiaciones`).
 */
@Component({
  selector: 'app-fixed-payments-page',
  imports: [EmptyState, LoansPanel, MatTabsModule, RouterLink, SubscriptionsPanel],
  templateUrl: './fixed-payments-page.html',
  styleUrl: './fixed-payments-page.scss',
})
export class FixedPaymentsPage {
  protected readonly texts = TEXTS;
  protected readonly db = inject(DbService);
  protected readonly accounts = inject(AccountSelection);
  private readonly now = inject(TODAY);

  /** `?pestana=financiaciones`. */
  readonly pestana = input<string>();

  protected readonly loansTab = LOANS_TAB;
  protected readonly tab = computed(() => (this.pestana() === LOANS_TAB ? 1 : 0));

  private readonly params = computed(() => {
    const accountId = this.accounts.accountId();
    return this.db.ready() && accountId !== null
      ? { accountId, version: this.db.dataVersion() }
      : undefined;
  });

  private readonly fixedRows = resource({
    params: () => this.params(),
    loader: ({ params, abortSignal }) => this.db.fixedPayments(params.accountId, abortSignal),
  });

  private readonly loanRows = resource({
    params: () => this.params(),
    loader: ({ params, abortSignal }) => this.db.loans(params.accountId, abortSignal),
  });

  /** Hoy, al abrir la página y cada vez que cambian los datos. */
  protected readonly today = computed(() => {
    this.params();
    return this.now();
  });

  /**
   * Mientras se vuelven a leer (tras aceptar una sugerencia, por ejemplo), los datos anteriores:
   * así la página no se vacía ni pierde lo que se acaba de decir.
   */
  private readonly lastFixedRows = linkedSignal<
    readonly FixedPaymentRow[] | undefined,
    readonly FixedPaymentRow[] | undefined
  >({
    source: () => this.fixedRows.value(),
    computation: (rows, previous) => rows ?? previous?.value,
  });

  private readonly lastLoanRows = linkedSignal<
    readonly LoanRow[] | undefined,
    readonly LoanRow[] | undefined
  >({
    source: () => this.loanRows.value(),
    computation: (rows, previous) => rows ?? previous?.value,
  });

  protected readonly fixed = computed(() => {
    const rows = this.lastFixedRows();
    return rows ? groupFixedPayments(rows, this.today()) : null;
  });

  protected readonly loans = computed(() => {
    const rows = this.lastLoanRows();
    return rows ? groupLoans(rows) : null;
  });

  protected readonly kpis = computed(() => {
    const fixed = this.fixed();
    const loans = this.loans();
    if (!fixed || !loans) return [];
    const t = TEXTS.fixedPayments;
    const subs = fixed.subscriptions.length;
    const bills = fixed.bills.length;
    const shared = loans.monthlyMineCents !== loans.monthlyCents;
    return [
      {
        key: 'fixed',
        label: t.activeFixed,
        value: String(subs + bills),
        detail: fill(t.activeFixedDetail, { subs, bills }),
      },
      {
        key: 'month',
        label: t.perMonth,
        value: formatCents(fixed.perMonthCents),
        detail: fill(t.perYear, { amount: formatCents(fixed.perMonthCents * 12) }),
      },
      {
        key: 'loans',
        label: t.activeLoans,
        value: String(loans.active.length),
        detail: loans.active.length
          ? fill(shared ? t.loansQuotaMine : t.loansQuota, {
              amount: formatCents(loans.monthlyCents),
              mine: formatCents(loans.monthlyMineCents),
            })
          : t.noLoans,
      },
      {
        key: 'pending',
        label: t.pending,
        value: formatCents(loans.pendingCents),
        detail:
          loans.pendingMineCents !== loans.pendingCents
            ? fill(t.pendingMine, { amount: formatCents(loans.pendingMineCents) })
            : '',
      },
    ];
  });

  protected readonly subscriptionsLabel = computed(() => {
    const fixed = this.fixed();
    return fixed ? fixed.subscriptions.length + fixed.bills.length : 0;
  });

  protected readonly loansLabel = computed(() => this.loans()?.active.length ?? 0);
}
