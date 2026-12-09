import type { DescriptionSource } from '../rules/concept-rule';
import type { CategorySource } from '../suggestions/category-suggestion';

/** Movimiento revisado por el usuario, listo para guardarse. */
export interface ImportRowInput {
  readonly opDate: string;
  readonly valueDate: string | null;
  readonly amountCents: number;
  readonly balanceAfterCents: number | null;
  /** Concepto que se muestra: el original, el que dejan las reglas o el que escribe el usuario. */
  readonly description: string;
  /** Concepto del banco, intacto. */
  readonly originalDescription: string;
  /** De dónde sale `description` (ADR-0024). */
  readonly descriptionSource: DescriptionSource;
  readonly note: string | null;
  readonly bankReference: string | null;
  readonly categoryId: number | null;
  /** `ninguna` si y solo si no hay categoría. */
  readonly categorySource: CategorySource;
  /** La regla que propuso la categoría; solo con `categorySource = 'regla'`. */
  readonly ruleId: number | null;
  readonly dedupeHash: string;
  /** Mes al que se imputa si no es el de `opDate` (el libro de gastos, ADR-0037); si no, `null`. */
  readonly bookedDate: string | null;
  /**
   * Si es la devolución de un gasto del mismo lote, la posición de ese gasto en `rows`: al
   * guardar se vinculan (ADR-0021). Los extractos no lo usan.
   */
  readonly refundOf: number | null;
}

/** Lote que se confirma tras la revisión. Se guarda entero o no se guarda nada. */
export interface ImportBatchInput {
  /** La cuenta a la que se sube el extracto, elegida por el usuario (ADR-0035). */
  readonly accountId: number;
  readonly profileId: string;
  readonly institution: string;
  readonly ibanLast4: string | null;
  readonly fileName: string;
  readonly fileSha256: string;
  readonly dateFrom: string;
  readonly dateTo: string;
  /** Saldo anterior al extracto; solo se usa en la primera importación de la cuenta. */
  readonly openingBalanceCents: number | null;
  readonly rows: readonly ImportRowInput[];
  /** Movimientos del fichero que ya estaban guardados. */
  readonly duplicateCount: number;
  /** Filas del fichero que no se pudieron leer. */
  readonly errorCount: number;
}

export interface ImportBatchResult {
  readonly inserted: number;
  /** Ya guardados: los que se sabían al revisar más los detectados al confirmar. */
  readonly duplicates: number;
  readonly accountName: string;
  /** Meses que han recibido movimientos, en orden. */
  readonly periods: readonly string[];
}

/** Categoría que se puede asignar a un movimiento: siempre una subcategoría. */
export interface CategoryOption {
  readonly id: number;
  /** `Principal › Subcategoría`. */
  readonly label: string;
}
