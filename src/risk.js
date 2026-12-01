import { describeIndex } from './diff.js';
import { isUnique } from './keys.js';
import { eqName, findTable } from './model.js';

/**
 * @typedef {'table removed'|'table renamed'|'column removed'|'not null without default'|'type changed'|'unique added'|'foreign key added'|'on delete cascade'|'index removed'|'other added'|'other removed'} RiskKind
 * @typedef {{kind: RiskKind, table: string|null, text: string}} Risk
 */

/**
 * Changes that can fail on existing data, lose data or lock tables, for the
 * reviewer to look at first. New tables hold no data yet, so only changes to
 * tables that exist on both sides count (besides dropping a table).
 *
 * @param {import('./model.js').Schema} before
 * @param {import('./model.js').Schema} after
 * @param {import('./diff.js').SchemaDiff} diff
 * @returns {Risk[]}
 */
export function findRisks(before, after, diff) {
  /** @type {Risk[]} */
  const risks = [];
  for (const td of diff.tables.values()) {
    if (td.status === 'removed') {
      risks.push({ kind: 'table removed', table: td.name, text: `Drops table ${td.name}` });
      continue;
    }
    if (td.renamedFrom) {
      risks.push({ kind: 'table renamed', table: td.name, text: `Renames table ${td.renamedFrom} to ${td.name}` });
    }
    if (td.status === 'added') continue;
    const b = findTable(before.tables, td.name);
    const a = findTable(after.tables, td.name);

    for (const [key, cd] of td.columns) {
      if (cd.status === 'removed') {
        const name = b.columns.find((c) => c.name.toLowerCase() === key).name;
        risks.push({ kind: 'column removed', table: td.name, text: `Drops column ${td.name}.${name}` });
        continue;
      }
      const col = a.columns.find((c) => c.name.toLowerCase() === key);
      const old = b.columns.find((c) => c.name.toLowerCase() === key);
      const becameNotNull = col.notNull && (cd.status === 'added' || (cd.changed.notNull && !old.notNull));
      if (becameNotNull && col.default == null) {
        const what = cd.status === 'added' ? 'Adds NOT NULL column' : 'Makes column NOT NULL';
        risks.push({ kind: 'not null without default', table: td.name, text: `${what} ${td.name}.${col.name} without a default` });
      }
      if (cd.status === 'changed' && cd.changed.type) {
        risks.push({ kind: 'type changed', table: td.name, text: `Changes the type of ${td.name}.${col.name}: ${old.type || '—'} → ${col.type || '—'}` });
      }
    }

    for (const idx of td.indexes.added) {
      if (idx.unique) {
        const what = isUnique(idx) ? `(${idx.columns.join(', ')})` : describeIndex(idx);
        risks.push({ kind: 'unique added', table: td.name, text: `Adds a unique constraint on ${td.name} ${what}` });
      }
    }
    // Any foreign key whose columns and target did not exist before, including
    // one drawn as the same line with other columns. A key that only changed
    // its ON DELETE / ON UPDATE is not new.
    for (const fk of a.foreignKeys) {
      const existed = b.foreignKeys.some((o) => sameColumns(o, fk) && eqName(o.refTable, fk.refTable));
      if (!existed) {
        risks.push({
          kind: 'foreign key added',
          table: td.name,
          text: `Adds a foreign key ${td.name}(${fk.columns.join(', ')}) → ${fk.refTable}(${fk.refColumns.join(', ')})`,
        });
      }
    }
    for (const fk of a.foreignKeys) {
      if (fk.onDelete !== 'CASCADE') continue;
      const old = b.foreignKeys.find((o) => sameColumns(o, fk));
      if (old && old.onDelete !== 'CASCADE') {
        risks.push({
          kind: 'on delete cascade',
          table: td.name,
          text: `Changes ON DELETE of ${td.name}(${fk.columns.join(', ')}) → ${fk.refTable} to CASCADE (was ${old.onDelete})`,
        });
      }
    }
    for (const idx of td.indexes.removed) {
      risks.push({ kind: 'index removed', table: td.name, text: `Drops ${describeIndex(idx)} on ${td.name}` });
    }
  }
  for (const o of diff.others.removed) {
    risks.push({ kind: 'other removed', table: o.table, text: `Drops ${o.kind} ${o.name}` });
  }
  for (const o of diff.others.added) {
    risks.push({ kind: 'other added', table: o.table, text: `Adds ${o.kind} ${o.name}` });
  }
  return risks;
}

/**
 * @param {import('./model.js').ForeignKey} x
 * @param {import('./model.js').ForeignKey} y
 */
function sameColumns(x, y) {
  return x.columns.length === y.columns.length && x.columns.every((c, i) => eqName(c, y.columns[i]));
}
