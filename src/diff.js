import { relationEnds } from './cardinality.js';
import { compareNames, eqName, findTable } from './schema.js';

/**
 * @typedef {'added'|'removed'|'changed'} Status
 *
 * @typedef {object} TableDiff
 * @property {string} name
 * @property {Status|'unchanged'} status
 * @property {Map<string, Status>} columns  Keyed by lower-cased column name.
 * @property {Map<string, Status>} relations Keyed by {@link relationKey}.
 * @property {string[]} notes  Human readable descriptions of what changed.
 *
 * @typedef {object} SchemaDiff
 * @property {Map<string, TableDiff>} tables  Keyed by lower-cased table name; only tables that changed.
 * @property {boolean} hasChanges
 */

/**
 * Identifies a foreign key within its table by the referencing columns.
 * @param {import('./schema.js').ForeignKey} fk
 */
export function relationKey(fk) {
  return fk.columns.map((c) => c.toLowerCase()).join(',');
}

/**
 * Compact description of a column's keys, used to detect key changes.
 * @param {import('./schema.js').Table} table
 * @param {import('./schema.js').Column} col
 */
export function columnKeys(table, col) {
  const pk = col.pk > 0;
  const uk = table.uniques.some(
    (u) => u.some((c) => eqName(c, col.name)) && !(pk && u.every((c) => isPk(table, c))),
  );
  const refs = table.foreignKeys
    .filter((fk) => fk.columns.some((c) => eqName(c, col.name)))
    .map((fk) => {
      const i = fk.columns.findIndex((c) => eqName(c, col.name));
      return `${fk.refTable}.${fk.refColumns[i] ?? '?'}`;
    })
    .sort(compareNames);
  return { pk, uk, refs };
}

function isPk(table, name) {
  return table.columns.some((c) => c.pk > 0 && eqName(c.name, name));
}

/**
 * @param {import('./schema.js').Schema} before
 * @param {import('./schema.js').Schema} after
 * @returns {SchemaDiff}
 */
export function diffSchemas(before, after) {
  /** @type {Map<string, TableDiff>} */
  const tables = new Map();
  const names = new Map();
  for (const t of before.tables.values()) names.set(t.name.toLowerCase(), t.name);
  for (const t of after.tables.values()) names.set(t.name.toLowerCase(), t.name);

  for (const [key, displayName] of [...names.entries()].sort((a, b) => compareNames(a[0], b[0]))) {
    const b = findTable(before.tables, displayName);
    const a = findTable(after.tables, displayName);
    /** @type {TableDiff} */
    const td = { name: displayName, status: 'unchanged', columns: new Map(), relations: new Map(), notes: [] };

    if (b && !a) {
      td.status = 'removed';
      for (const c of b.columns) td.columns.set(c.name.toLowerCase(), 'removed');
      for (const fk of b.foreignKeys) td.relations.set(relationKey(fk), 'removed');
      td.notes.push('table removed');
    } else if (a && !b) {
      td.status = 'added';
      for (const c of a.columns) td.columns.set(c.name.toLowerCase(), 'added');
      for (const fk of a.foreignKeys) td.relations.set(relationKey(fk), 'added');
      td.notes.push('table added');
    } else if (a && b) {
      diffColumns(b, a, td);
      diffRelations(b, a, td);
      diffUniques(b, a, td);
      if (td.columns.size > 0 || td.relations.size > 0 || td.notes.length > 0) td.status = 'changed';
    }
    if (td.status !== 'unchanged') tables.set(key, td);
  }
  return { tables, hasChanges: tables.size > 0 };
}

/**
 * @param {import('./schema.js').Table} b
 * @param {import('./schema.js').Table} a
 * @param {TableDiff} td
 */
function diffColumns(b, a, td) {
  for (const bc of b.columns) {
    const ac = a.columns.find((c) => eqName(c.name, bc.name));
    if (!ac) {
      td.columns.set(bc.name.toLowerCase(), 'removed');
      td.notes.push(`column ${bc.name} removed`);
      continue;
    }
    const what = [];
    if (bc.type !== ac.type) what.push(`type ${bc.type || '(none)'} → ${ac.type || '(none)'}`);
    if (bc.notNull !== ac.notNull) what.push(ac.notNull ? 'now NOT NULL' : 'now nullable');
    if (bc.default !== ac.default) what.push(`default ${bc.default ?? '(none)'} → ${ac.default ?? '(none)'}`);
    const bk = columnKeys(b, bc);
    const ak = columnKeys(a, ac);
    if (bk.pk !== ak.pk) what.push(ak.pk ? 'now primary key' : 'no longer primary key');
    if (bk.uk !== ak.uk) what.push(ak.uk ? 'now unique' : 'no longer unique');
    if (bk.refs.join('|').toLowerCase() !== ak.refs.join('|').toLowerCase()) {
      what.push(`references ${bk.refs.join(', ') || '(none)'} → ${ak.refs.join(', ') || '(none)'}`);
    }
    if (what.length > 0) {
      td.columns.set(bc.name.toLowerCase(), 'changed');
      td.notes.push(`column ${ac.name}: ${what.join('; ')}`);
    }
  }
  for (const ac of a.columns) {
    if (!b.columns.some((c) => eqName(c.name, ac.name))) {
      td.columns.set(ac.name.toLowerCase(), 'added');
      td.notes.push(`column ${ac.name} added`);
    }
  }
}

/**
 * @param {import('./schema.js').Table} b
 * @param {import('./schema.js').Table} a
 * @param {TableDiff} td
 */
function diffRelations(b, a, td) {
  const bm = new Map(b.foreignKeys.map((fk) => [relationKey(fk), fk]));
  const am = new Map(a.foreignKeys.map((fk) => [relationKey(fk), fk]));
  for (const [key, bfk] of bm) {
    const afk = am.get(key);
    if (!afk) {
      td.relations.set(key, 'removed');
      td.notes.push(`foreign key (${bfk.columns.join(', ')}) → ${bfk.refTable} removed`);
      continue;
    }
    const target = (fk) => `${fk.refTable}(${fk.refColumns.join(', ')})`.toLowerCase();
    const be = relationEnds(b, bfk);
    const ae = relationEnds(a, afk);
    if (target(bfk) !== target(afk) || be.parent !== ae.parent || be.child !== ae.child) {
      td.relations.set(key, 'changed');
      // Every column of a re-pointed foreign key is shown as changed.
      for (const c of afk.columns) {
        if (!td.columns.has(c.toLowerCase())) td.columns.set(c.toLowerCase(), 'changed');
      }
      if (target(bfk) !== target(afk)) {
        td.notes.push(
          `foreign key (${afk.columns.join(', ')}) now references ${afk.refTable}(${afk.refColumns.join(', ')})`,
        );
      } else {
        td.notes.push(`foreign key (${afk.columns.join(', ')}) → ${afk.refTable}: cardinality changed`);
      }
    }
  }
  for (const [key, afk] of am) {
    if (!bm.has(key)) {
      td.relations.set(key, 'added');
      td.notes.push(`foreign key (${afk.columns.join(', ')}) → ${afk.refTable} added`);
    }
  }
}

/**
 * Composite unique keys can change without any single column's flags changing.
 * @param {import('./schema.js').Table} b
 * @param {import('./schema.js').Table} a
 * @param {TableDiff} td
 */
function diffUniques(b, a, td) {
  const fmt = (u) => u.map((c) => c.toLowerCase()).join(',');
  const bs = new Set(b.uniques.map(fmt));
  const as = new Set(a.uniques.map(fmt));
  const mark = (u) => {
    for (const c of u) {
      const key = c.toLowerCase();
      const onBoth = b.columns.some((x) => eqName(x.name, c)) && a.columns.some((x) => eqName(x.name, c));
      if (onBoth && !td.columns.has(key)) td.columns.set(key, 'changed');
    }
  };
  for (const u of a.uniques) {
    if (u.length > 1 && !bs.has(fmt(u))) {
      td.notes.push(`unique (${u.join(', ')}) added`);
      mark(u);
    }
  }
  for (const u of b.uniques) {
    if (u.length > 1 && !as.has(fmt(u))) {
      td.notes.push(`unique (${u.join(', ')}) removed`);
      mark(u);
    }
  }
}
