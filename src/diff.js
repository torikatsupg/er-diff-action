import { relationEnds, SYMBOL_LABELS } from './cardinality.js';
import { compareNames, eqName, findTable } from './schema.js';

/**
 * @typedef {'added'|'removed'|'changed'} Status
 *
 * @typedef {object} TableDiff
 * @property {string} name
 * @property {'added'|'removed'|'changed'} status
 * @property {Map<string, Status>} columns  Keyed by lower-cased column name.
 *   "changed" means the type, NOT NULL, default or keys (PK / FK / UK) differ.
 * @property {{removed: import('./schema.js').ForeignKey[], added: import('./schema.js').ForeignKey[]}} relations
 *   Foreign keys of this table that exist on one side only. A foreign key whose
 *   columns, target or cardinality changed is both removed (old) and added (new).
 * @property {string[]} notes  Human readable descriptions of what changed.
 *
 * @typedef {object} SchemaDiff
 * @property {Map<string, TableDiff>} tables  Keyed by lower-cased table name; only tables that changed.
 * @property {boolean} hasChanges
 */

/**
 * The key markers shown for a column, e.g. "PK FK".
 * @param {import('./schema.js').Table} table
 * @param {import('./schema.js').Column} col
 */
export function columnKeys(table, col) {
  const pk = col.pk > 0;
  const fk = table.foreignKeys.some((f) => f.columns.some((c) => eqName(c, col.name)));
  const uk = table.uniques.some(
    (u) => u.some((c) => eqName(c, col.name)) && !(pk && u.every((c) => isPk(table, c))),
  );
  return [pk ? 'PK' : '', fk ? 'FK' : '', uk ? 'UK' : ''].filter(Boolean).join(' ');
}

function isPk(table, name) {
  return table.columns.some((c) => c.pk > 0 && eqName(c.name, name));
}

/**
 * Everything that defines how a relationship is drawn: the referencing
 * columns, the target and the cardinality of both ends.
 * @param {import('./schema.js').Table} table
 * @param {import('./schema.js').ForeignKey} fk
 */
export function relationSignature(table, fk) {
  const ends = relationEnds(table, fk);
  return [
    fk.columns.join(','),
    fk.refTable,
    fk.refColumns.join(','),
    ends.parent,
    ends.child,
  ]
    .join('|')
    .toLowerCase();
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
    const td = {
      name: a?.name ?? displayName,
      status: 'changed',
      columns: new Map(),
      relations: { removed: [], added: [] },
      notes: [],
    };

    if (b && !a) {
      td.status = 'removed';
      for (const c of b.columns) td.columns.set(c.name.toLowerCase(), 'removed');
      td.relations.removed.push(...b.foreignKeys);
      td.notes.push('table removed');
    } else if (a && !b) {
      td.status = 'added';
      for (const c of a.columns) td.columns.set(c.name.toLowerCase(), 'added');
      td.relations.added.push(...a.foreignKeys);
      td.notes.push('table added');
    } else if (a && b) {
      diffColumns(b, a, td);
      diffRelations(b, a, td);
      diffUniques(b, a, td);
      if (td.notes.length === 0) continue;
    }
    tables.set(key, td);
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
    if (bc.notNull !== ac.notNull) what.push(ac.notNull ? 'NULL → NOT NULL' : 'NOT NULL → NULL');
    if (bc.default !== ac.default) what.push(`default ${bc.default ?? '(none)'} → ${ac.default ?? '(none)'}`);
    const bk = columnKeys(b, bc);
    const ak = columnKeys(a, ac);
    if (bk !== ak) what.push(`keys ${bk || '(none)'} → ${ak || '(none)'}`);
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
  const bs = new Set(b.foreignKeys.map((fk) => relationSignature(b, fk)));
  const as = new Set(a.foreignKeys.map((fk) => relationSignature(a, fk)));
  td.relations.removed = b.foreignKeys.filter((fk) => !as.has(relationSignature(b, fk)));
  td.relations.added = a.foreignKeys.filter((fk) => !bs.has(relationSignature(a, fk)));

  const cols = (fk) => fk.columns.map((c) => c.toLowerCase()).join(',');
  const desc = (fk) => `(${fk.columns.join(', ')}) → ${fk.refTable}(${fk.refColumns.join(', ')})`;
  for (const old of td.relations.removed) {
    const repl = td.relations.added.find((n) => cols(n) === cols(old));
    if (!repl) {
      td.notes.push(`foreign key ${desc(old)} removed`);
    } else if (desc(repl).toLowerCase() !== desc(old).toLowerCase()) {
      td.notes.push(`foreign key (${old.columns.join(', ')}) now references ${repl.refTable}(${repl.refColumns.join(', ')})`);
    } else {
      const be = relationEnds(b, old);
      const ae = relationEnds(a, repl);
      const card = (e) => `${SYMBOL_LABELS[e.child]} to ${SYMBOL_LABELS[e.parent]}`;
      td.notes.push(`foreign key ${desc(repl)}: ${card(be)} → ${card(ae)}`);
    }
  }
  for (const fk of td.relations.added) {
    if (!td.relations.removed.some((o) => cols(o) === cols(fk))) td.notes.push(`foreign key ${desc(fk)} added`);
  }
}

/**
 * Composite unique keys are listed in the notes; they have no row of their own.
 * @param {import('./schema.js').Table} b
 * @param {import('./schema.js').Table} a
 * @param {TableDiff} td
 */
function diffUniques(b, a, td) {
  const fmt = (u) => u.map((c) => c.toLowerCase()).join(',');
  const bs = new Set(b.uniques.map(fmt));
  const as = new Set(a.uniques.map(fmt));
  for (const u of a.uniques) {
    if (u.length > 1 && !bs.has(fmt(u))) td.notes.push(`unique (${u.join(', ')}) added`);
  }
  for (const u of b.uniques) {
    if (u.length > 1 && !as.has(fmt(u))) td.notes.push(`unique (${u.join(', ')}) removed`);
  }
}
