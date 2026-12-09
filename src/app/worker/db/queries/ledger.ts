import type { SqlDb } from '../sql-db';

/** Clave de `settings` con la categoría elegida para cada bloque del libro (ADR-0037). */
export const LEDGER_CATEGORIES_KEY = 'libro.categorias';
const MAX_BLOCKS = 500;
const MAX_KEY = 200;

/** La categoría que se eligió la última vez para cada bloque (`VARIABLES › Hogar`). */
export function ledgerCategories(db: SqlDb): Record<string, number> {
  const value = db.value('SELECT value FROM settings WHERE key = ?', [LEDGER_CATEGORIES_KEY]);
  if (typeof value !== 'string') return {};
  try {
    return sanitize(JSON.parse(value) as unknown, false) as Record<string, number>;
  } catch {
    return {};
  }
}

/**
 * Recuerda la categoría de los bloques indicados para la próxima importación; un `null` olvida
 * la del bloque. Los demás bloques se conservan.
 */
export function saveLedgerCategories(
  db: SqlDb,
  changes: Readonly<Record<string, number | null>>,
): undefined {
  return db.transaction(() => {
    const merged = new Map(Object.entries(ledgerCategories(db)));
    for (const [key, id] of Object.entries(changes)) {
      if (id === null) merged.delete(key);
      else merged.set(key, id);
    }
    db.run(
      `INSERT INTO settings (key, value) VALUES (?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
      [LEDGER_CATEGORIES_KEY, JSON.stringify(Object.fromEntries(merged))],
    );
    return undefined;
  });
}

/** Los parámetros llegan de otro hilo: se comprueba su forma antes de tocar la BD. */
export function ledgerCategoriesParam(params: unknown): Record<string, number | null> {
  const changes =
    typeof params === 'object' && params !== null
      ? (params as { categories?: unknown }).categories
      : undefined;
  return sanitize(changes, true, true);
}

function sanitize(
  value: unknown,
  allowNull: boolean,
  strict = false,
): Record<string, number | null> {
  const fail = () => {
    if (strict) throw new RangeError('Categorías del libro no válidas.');
  };
  const result: Record<string, number | null> = {};
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    fail();
    return result;
  }
  const entries = Object.entries(value);
  if (entries.length > MAX_BLOCKS) fail();
  for (const [key, id] of entries.slice(0, MAX_BLOCKS)) {
    const validKey = key.trim() !== '' && key.length <= MAX_KEY;
    const validId = (Number.isSafeInteger(id) && Number(id) > 0) || (allowNull && id === null);
    if (validKey && validId) result[key] = id as number | null;
    else fail();
  }
  return result;
}
