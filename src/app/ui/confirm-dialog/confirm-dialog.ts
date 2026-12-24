import { Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';

/** Una consecuencia de lo que se confirma, con su icono. */
export interface ConfirmDetail {
  readonly icon: string;
  readonly text: string;
}

export interface ConfirmDialogData {
  readonly title: string;
  /** Un párrafo por línea. */
  readonly lines: readonly string[];
  /** Las consecuencias, en una lista después de los párrafos. */
  readonly details?: readonly ConfirmDetail[];
  /** Una última aclaración, en gris. */
  readonly note?: string;
  readonly confirm: string;
  readonly cancel: string;
}

/**
 * Diálogo de confirmación de una acción que no se puede deshacer. Se cierra con `true` solo si
 * se confirma; el foco empieza en «Cancelar». Ábrelo con `role: 'alertdialog'`.
 */
@Component({
  selector: 'app-confirm-dialog',
  imports: [MatButtonModule, MatDialogModule, MatIconModule],
  template: `
    <h2 mat-dialog-title>{{ data.title }}</h2>
    <mat-dialog-content>
      @for (line of data.lines; track line) {
        <p>{{ line }}</p>
      }
      @if (data.details?.length) {
        <ul>
          @for (detail of data.details; track detail.text) {
            <li>
              <mat-icon [fontIcon]="detail.icon" aria-hidden="true" />
              <span>{{ detail.text }}</span>
            </li>
          }
        </ul>
      }
      @if (data.note) {
        <p class="note">{{ data.note }}</p>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button type="button" cdkFocusInitial [mat-dialog-close]="false">
        {{ data.cancel }}
      </button>
      <button mat-flat-button type="button" class="confirm" [mat-dialog-close]="true">
        {{ data.confirm }}
      </button>
    </mat-dialog-actions>
  `,
  styles: `
    p {
      margin: 0 0 12px;

      &:last-child {
        margin-bottom: 0;
      }
    }

    p,
    li {
      overflow-wrap: anywhere;
    }

    ul {
      display: flex;
      flex-direction: column;
      gap: 8px;
      margin: 0 0 12px;
      padding: 0;
      list-style: none;
    }

    li {
      display: flex;
      gap: 10px;
      font: var(--mat-sys-body-medium);
    }

    li mat-icon {
      flex: none;
      width: 20px;
      height: 20px;
      font-size: 20px;
    }

    .note {
      font: var(--mat-sys-body-medium);
    }

    .confirm {
      --mat-button-filled-container-color: var(--mat-sys-error);
      --mat-button-filled-label-text-color: var(--mat-sys-on-error);
    }
  `,
})
export class ConfirmDialog {
  protected readonly data = inject<ConfirmDialogData>(MAT_DIALOG_DATA);
}
