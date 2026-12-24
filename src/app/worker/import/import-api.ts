import type { ImportedStatement } from '@domain/imports/imported-statement';
import type { LedgerBook } from '@domain/imports/ledger/ledger-book';
import type { ImportFile } from '@domain/imports/ledger/ledger-file';

/**
 * Contrato RPC del worker de hojas de cálculo: lee ficheros bancarios y escribe el libro de
 * gastos exportado. No toca la base de datos.
 */
export interface ImportApi {
  /** Lee un extracto y lo deja listo para revisar. Lanza `StatementError` si no es utilizable. */
  readStatement: {
    params: { name: string; bytes: ArrayBuffer };
    result: ImportedStatement;
  };
  /**
   * Lee un fichero de la página de importar: el libro de gastos si lo es (ADR-0037) y, si no,
   * un extracto. Lanza `StatementError` si no es ninguno de los dos.
   */
  readImportFile: {
    params: { name: string; bytes: ArrayBuffer };
    result: ImportFile;
  };
  /** El libro de gastos exportado (ADR-0043), como fichero `.xlsx`. */
  writeLedgerBook: {
    params: LedgerBook;
    result: Uint8Array<ArrayBuffer>;
  };
}
