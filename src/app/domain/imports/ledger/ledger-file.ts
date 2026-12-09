import { sha256HexOfText } from '../../crypto/sha256';
import type { ImportedStatement } from '../imported-statement';
import { LEDGER_PROFILE_ID, type Ledger, type LedgerMovement } from './ledger';

export interface LedgerFileMovement extends LedgerMovement {
  /** Huella para no guardar dos veces el mismo movimiento al volver a subir el libro. */
  readonly dedupeHash: string;
}

/** Libro leído y listo para revisar (ADR-0037): nada de esto se ha guardado todavía. */
export interface LedgerFile extends Omit<Ledger, 'movements'> {
  readonly profileId: string;
  readonly fileName: string;
  readonly fileSha256: string;
  readonly movements: readonly LedgerFileMovement[];
}

/** Lo que sale de leer un fichero en la página de importar: un extracto o un libro. */
export type ImportFile =
  | { readonly kind: 'extracto'; readonly statement: ImportedStatement }
  | { readonly kind: 'libro'; readonly ledger: LedgerFile };

export function prepareLedger(
  ledger: Ledger,
  file: { readonly name: string; readonly sha256: string },
): LedgerFile {
  return {
    ...ledger,
    profileId: LEDGER_PROFILE_ID,
    fileName: file.name,
    fileSha256: file.sha256,
    movements: withDedupeHashes(ledger.movements),
  };
}

/**
 * Huella de cada movimiento sobre lo que dice el libro (hoja, fecha, importe y concepto), sin la
 * celda: añadir filas no cambia la de las demás. Lo que el usuario escriba en la revisión, como
 * la fecha que faltaba, no cuenta. Un contador separa dos filas idénticas de la misma hoja.
 */
function withDedupeHashes(movements: readonly LedgerMovement[]): LedgerFileMovement[] {
  const seen = new Map<string, number>();
  return movements.map((movement) => {
    const base = JSON.stringify([
      LEDGER_PROFILE_ID,
      movement.sheet,
      movement.opDate,
      movement.amountCents,
      movement.description,
    ]);
    const repeat = seen.get(base) ?? 0;
    seen.set(base, repeat + 1);
    return { ...movement, dedupeHash: sha256HexOfText(`${base}#${repeat}`) };
  });
}
