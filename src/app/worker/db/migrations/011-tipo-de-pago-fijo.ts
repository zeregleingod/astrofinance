import type { Migration } from './migration';

/**
 * Cada pago fijo es una suscripción (plataformas, gimnasio, tarifas) o un recibo (seguros,
 * impuestos…), y se enseñan por separado (ADR-0040). Los que se dieron de alta a mano eran los
 * previstos declarados (IBI, seguros): pasan a recibos; los detectados, a suscripciones.
 */
export const migration011: Migration = {
  version: 11,
  name: 'tipo-de-pago-fijo',
  sql: /* sql */ `
ALTER TABLE recurring_series ADD COLUMN
  kind TEXT NOT NULL DEFAULT 'suscripcion' CHECK (kind IN ('suscripcion', 'recibo'));

UPDATE recurring_series SET kind = 'recibo' WHERE source = 'manual';
`,
};
