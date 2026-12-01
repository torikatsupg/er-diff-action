import { compareNames, findTable, nameKey, useDialect } from './model.js';

/**
 * Chooses the tables to draw.
 *
 * - scope "related" (default): tables that changed, plus tables linked to them
 *   by a foreign key (in either direction, in either version).
 * - scope "all": every table.
 *
 * @param {import('./model.js').Schema} before
 * @param {import('./model.js').Schema} after
 * @param {import('./diff.js').SchemaDiff} diff
 * @param {'related'|'all'} scope
 * @returns {Set<string>} Lower-cased table names.
 */
export function selectTables(before, after, diff, scope) {
  useDialect(after.dialect);
  const changed = new Set(diff.tables.keys());
  const selected = new Set(changed);
  for (const s of [before, after]) {
    for (const t of s.tables.values()) {
      const child = nameKey(t.name);
      if (scope === 'all') {
        selected.add(child);
        continue;
      }
      for (const fk of t.foreignKeys) {
        const parentTable = findTable(s.tables, fk.refTable);
        if (!parentTable) continue;
        const parent = nameKey(parentTable.name);
        if (changed.has(child)) selected.add(parent);
        if (changed.has(parent)) selected.add(child);
      }
    }
  }
  return new Set([...selected].sort(compareNames));
}
