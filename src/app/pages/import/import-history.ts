import { LiveAnnouncer } from '@angular/cdk/a11y';
import { Component, ElementRef, inject, input, resource, signal, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { DbService } from '@services/db/db-service';
import type { AccountRow } from '@domain/accounts/account';
import type { ImportRecord, ImportUndoPreview } from '@domain/imports/import-record';
import {
  ConfirmDialog,
  type ConfirmDetail,
  type ConfirmDialogData,
} from '@ui/confirm-dialog/confirm-dialog';
import { dateToIso } from '@ui/dates/es-datepicker';
import { fill, fillCount } from '@ui/format/fill-text';
import { IsoDatePipe } from '@ui/format/iso-date-pipe';
import { PeriodLabelPipe } from '@ui/format/period-label-pipe';
import { TEXTS } from '@ui/texts';

const t = TEXTS.imports.history;

/**
 * Las importaciones anteriores de la cuenta elegida (ADR-0045). Cada una se puede deshacer, con
 * confirmación: se borran sus movimientos y queda en la lista como deshecha.
 */
@Component({
  selector: 'app-import-history',
  imports: [IsoDatePipe, MatButtonModule, MatIconModule, PeriodLabelPipe],
  templateUrl: './import-history.html',
  styleUrl: './import-history.scss',
})
export class ImportHistory {
  protected readonly texts = TEXTS;
  private readonly db = inject(DbService);
  private readonly dialog = inject(MatDialog);
  private readonly announcer = inject(LiveAnnouncer);
  private readonly title = viewChild('title', { read: ElementRef });

  readonly account = input.required<Pick<AccountRow, 'id' | 'name'>>();

  protected readonly error = signal<string | null>(null);

  protected readonly imports = resource({
    params: () =>
      this.db.ready() ? { id: this.account().id, version: this.db.dataVersion() } : undefined,
    loader: ({ params, abortSignal }) => this.db.imports(params.id, abortSignal),
  });

  /** El día en que se importó, en la hora de este ordenador. */
  protected importedOn(record: ImportRecord): string {
    return dateToIso(new Date(record.importedAt));
  }

  protected intro(): string {
    return fill(t.intro, { account: this.account().name });
  }

  protected async undo(record: ImportRecord): Promise<void> {
    this.error.set(null);
    let preview: ImportUndoPreview;
    try {
      preview = await this.db.importUndoPreview(record.id);
    } catch {
      this.error.set(t.undoError);
      return;
    }
    this.dialog
      .open<ConfirmDialog, ConfirmDialogData, boolean>(ConfirmDialog, {
        data: this.confirmation(record, preview),
        role: 'alertdialog',
        maxWidth: '480px',
      })
      .afterClosed()
      .subscribe((confirmed) => {
        if (confirmed) void this.confirmed(record);
      });
  }

  private confirmation(record: ImportRecord, preview: ImportUndoPreview): ConfirmDialogData {
    const details: ConfirmDetail[] = [];
    const add = (icon: string, count: number, text: { one: string; many: string }) => {
      if (count > 0) details.push({ icon, text: fillCount(text, count) });
    };
    add('edit', preview.edited, t.edited);
    add('link', preview.linked, t.linked);
    add('event_repeat', preview.installments, t.installments);
    return {
      title: t.question,
      lines: [
        fillCount(t.deleted, preview.movements, {
          account: this.account().name,
          file: record.fileName,
        }),
      ],
      details,
      note: t.note,
      confirm: fill(t.confirm, { count: preview.movements }),
      cancel: TEXTS.imports.cancel,
    };
  }

  private async confirmed(record: ImportRecord): Promise<void> {
    try {
      const deleted = await this.db.undoImport(record.id);
      void this.announcer.announce(fillCount(t.done, deleted));
      // El botón de la fila desaparece: el foco pasa al título de la lista.
      (this.title()?.nativeElement as HTMLElement | undefined)?.focus();
    } catch {
      this.error.set(t.undoError);
    }
  }
}
