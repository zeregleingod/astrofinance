import { Service, inject, signal } from '@angular/core';
import {
  LedgerBookError,
  buildLedgerBook,
  ledgerBookFileName,
  type LedgerLanguage,
} from '@domain/imports/ledger/ledger-book';
import type { ImportApi } from '@worker/import/import-api';
import { DbService } from '@services/db/db-service';
import { FileSaver } from '@services/files/file-saver';
import { IMPORT_WORKER_FACTORY } from '@services/import/statement-reader';
import { RpcClient } from '../rpc/rpc-client';

/** Por qué no se ha podido exportar. */
export type LedgerExportFailure = 'sin-movimientos' | 'desconocido';

export interface LedgerExportRequest {
  readonly year: number;
  readonly accountId: number;
  readonly accountName: string;
  readonly language: LedgerLanguage;
  /** Cómo se llama el tipo de fichero en el diálogo de guardado. */
  readonly fileDescription: string;
}

/** Cargar SheetJS y escribir el libro puede tardar en móviles modestos. */
const WRITE_TIMEOUT_MS = 30_000;

/**
 * Exporta un año de una cuenta al libro de gastos en Excel (ADR-0043), el mismo formato que se
 * importa (ADR-0037). Los datos salen de la BD, el contenido lo decide el dominio y el `.xlsx`
 * lo escribe el worker de hojas de cálculo, que se crea para cada exportación.
 */
@Service()
export class LedgerExporter {
  private readonly db = inject(DbService);
  private readonly saver = inject(FileSaver);
  private readonly createWorker = inject(IMPORT_WORKER_FACTORY);

  private readonly busyState = signal(false);
  private readonly errorState = signal<LedgerExportFailure | null>(null);
  private readonly savedState = signal<string | null>(null);

  readonly busy = this.busyState.asReadonly();
  readonly error = this.errorState.asReadonly();
  /** El nombre del último fichero guardado. */
  readonly saved = this.savedState.asReadonly();

  /** Devuelve `false` si el usuario cancela el diálogo de guardado. */
  async download(request: LedgerExportRequest): Promise<boolean> {
    this.busyState.set(true);
    this.errorState.set(null);
    this.savedState.set(null);
    try {
      const [transactions, categories] = await Promise.all([
        this.db.allTransactions(request.accountId),
        this.db.categoryTree(),
      ]);
      const book = buildLedgerBook({ ...request, transactions, categories });
      const fileName = ledgerBookFileName(request);
      const saved = await this.saver.save(
        {
          name: fileName,
          mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          extension: '.xlsx',
          description: request.fileDescription,
        },
        () => this.write(book),
      );
      if (saved) this.savedState.set(fileName);
      return saved;
    } catch (error) {
      this.errorState.set(error instanceof LedgerBookError ? 'sin-movimientos' : 'desconocido');
      return true;
    } finally {
      this.busyState.set(false);
    }
  }

  /** Olvida el resultado de la última exportación. */
  clearResult(): void {
    this.errorState.set(null);
    this.savedState.set(null);
  }

  private async write(
    book: ImportApi['writeLedgerBook']['params'],
  ): Promise<Uint8Array<ArrayBuffer>> {
    const worker = this.createWorker();
    const client = new RpcClient<ImportApi>(worker);
    try {
      return await client.call('writeLedgerBook', book, { timeoutMs: WRITE_TIMEOUT_MS });
    } finally {
      client.dispose();
      worker.terminate();
    }
  }
}
