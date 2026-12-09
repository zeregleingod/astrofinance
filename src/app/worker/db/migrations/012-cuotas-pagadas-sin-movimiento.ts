import type { Migration } from './migration';

/**
 * Una cuota de una financiación puede estar pagada sin que su movimiento esté en la app (por
 * ejemplo, de antes de importar los extractos): se marca al darla de alta (ADR-0041).
 */
export const migration012: Migration = {
  version: 12,
  name: 'cuotas-pagadas-sin-movimiento',
  sql: /* sql */ `
ALTER TABLE loan_installments ADD COLUMN
  paid_off_book INTEGER NOT NULL DEFAULT 0 CHECK (paid_off_book IN (0, 1));
`,
};
