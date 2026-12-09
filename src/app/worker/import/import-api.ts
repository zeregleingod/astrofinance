import type { ImportedStatement } from '@domain/imports/imported-statement';
import type { ImportFile } from '@domain/imports/ledger/ledger-file';

/** Contrato RPC del worker que lee ficheros bancarios. No toca la base de datos. */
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
}
