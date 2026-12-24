import { Component, input, model } from '@angular/core';
import { FormField, type FieldTree } from '@angular/forms/signals';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import type { MovementKind } from '@domain/transactions/new-transaction';
import { TEXTS } from '@ui/texts';

/**
 * El importe de un movimiento a mano (ADR-0045): si es un gasto o un ingreso y cuánto, escrito
 * sin signo. El error lo pone el campo del formulario.
 */
@Component({
  selector: 'app-amount-field',
  imports: [FormField, MatButtonToggleModule, MatFormFieldModule, MatInputModule],
  template: `
    <mat-button-toggle-group
      hideSingleSelectionIndicator
      [attr.aria-label]="t.kind"
      [value]="kind()"
      (change)="kind.set($event.value)"
    >
      <mat-button-toggle value="gasto">{{ t.expense }}</mat-button-toggle>
      <mat-button-toggle value="ingreso">{{ t.income }}</mat-button-toggle>
    </mat-button-toggle-group>

    <mat-form-field appearance="outline" subscriptSizing="dynamic">
      <mat-label>{{ texts.transactions.amount }}</mat-label>
      <input
        matInput
        cdkFocusInitial
        class="amount-input"
        inputmode="decimal"
        autocomplete="off"
        [formField]="field()"
        [attr.aria-invalid]="showError()"
        [attr.aria-describedby]="showError() ? 'amount-error' : null"
      />
      <span matTextSuffix class="euro">€</span>
    </mat-form-field>
    @if (showError()) {
      <p id="amount-error" class="alert">{{ t.errors.amount }}</p>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 12px;
    }

    mat-button-toggle-group {
      --mat-button-toggle-height: 44px;
      --mat-button-toggle-selected-state-background-color: var(--mat-sys-primary);
      --mat-button-toggle-selected-state-text-color: var(--mat-sys-on-primary);

      box-sizing: border-box;
      width: 100%;
    }

    mat-button-toggle {
      flex: 1;
    }

    mat-form-field {
      width: 100%;
    }

    .amount-input {
      font-size: 1.375rem;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
    }

    .euro {
      font-size: 1.25rem;
      font-weight: 600;
      color: var(--mat-sys-on-surface-variant);
    }

    .alert {
      margin: -8px 0 0;
      font: var(--mat-sys-body-small);
      font-weight: 500;
      color: var(--mat-sys-error);
    }
  `,
})
export class AmountField {
  protected readonly texts = TEXTS;
  protected readonly t = TEXTS.transactions.create;

  readonly kind = model.required<MovementKind>();
  readonly field = input.required<FieldTree<string>>();
  readonly showError = input(false);
}
