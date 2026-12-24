/** Una importación guardada en una cuenta (ADR-0045). */
export interface ImportRecord {
  readonly id: number;
  readonly fileName: string;
  /** Cuándo se importó, en ISO 8601 (UTC). */
  readonly importedAt: string;
  readonly dateFrom: string;
  readonly dateTo: string;
  /** Los movimientos que guardó. */
  readonly saved: number;
  /** Los que siguen guardados: 0 si se deshizo o se han borrado uno a uno. */
  readonly remaining: number;
  readonly undone: boolean;
}

/** Lo que se lleva por delante deshacer una importación. */
export interface ImportUndoPreview {
  /** Los movimientos que se borrarán. */
  readonly movements: number;
  /** De ellos, los que se han cambiado o dividido desde que se importaron. */
  readonly edited: number;
  /** De ellos, los vinculados con movimientos que no son de esta importación. */
  readonly linked: number;
  /** Las cuotas de financiaciones que vuelven a estar pendientes. */
  readonly installments: number;
}
