import { compareNames, findTable } from './schema.js';

/**
 * Chooses the tables to draw. The same set is used for both diagrams so they
 * are easy to compare.
 *
 * - scope "related" (default): tables that changed, plus tables linked to them
 *   by a foreign key (in either direction, in either version).
 * - scope "all": every table.
 *
 * Changed tables are kept first when the list is cut to `maxTables`.
 *
 * @param {import('./schema.js').Schema} before
 * @param {import('./schema.js').Schema} after
 * @param {import('./diff.js').SchemaDiff} diff
 * @param {{scope: 'related'|'all', maxTables: number}} options
 * @returns {{tables: Set<string>, total: number, omitted: number}}
 *   `tables` holds lower-cased names; `total` is the number of candidate tables.
 */
export function selectTables(before, after, diff, { scope, maxTables }) {
  const changed = [...diff.tables.keys()].sort(compareNames);
  const changedSet = new Set(changed);

  /** @type {Set<string>} */
  const others = new Set();
  if (scope === 'all') {
    for (const s of [before, after]) {
      for (const t of s.tables.values()) others.add(t.name.toLowerCase());
    }
  } else {
    for (const s of [before, after]) {
      for (const t of s.tables.values()) {
        const child = t.name.toLowerCase();
        for (const fk of t.foreignKeys) {
          const parentTable = findTable(s.tables, fk.refTable);
          if (!parentTable) continue;
          const parent = parentTable.name.toLowerCase();
          if (changedSet.has(child)) others.add(parent);
          if (changedSet.has(parent)) others.add(child);
        }
      }
    }
  }
  for (const c of changed) others.delete(c);

  const ordered = [...changed, ...[...others].sort(compareNames)];
  const limit = Math.max(1, maxTables);
  const kept = ordered.slice(0, limit);
  return { tables: new Set(kept), total: ordered.length, omitted: ordered.length - kept.length };
}
