import { MULTIPLICITY, relationEnds } from './cardinality.js';
import { keySignature } from './keys.js';
import { compareNames, eqName, findTable } from './model.js';

/**
 * @typedef {'added'|'removed'|'changed'} Status
 *
 * @typedef {object} ColumnDiff
 * @property {Status} status
 * @property {{type?: true, notNull?: true, default?: true, keys?: true}} changed  For "changed": what changed.
 *
 * @typedef {object} TableDiff
 * @property {string} name
 * @property {Status} status
 * @property {Map<string, ColumnDiff>} columns  Keyed by lower-cased column name.
 * @property {{removed: import('./model.js').ForeignKey[], added: import('./model.js').ForeignKey[], changed: RelationChange[]}} relations
 *   A relationship that still connects the same two tables but changed in any
 *   way (columns, referenced columns, ON DELETE / ON UPDATE, cardinality) is
 *   "changed" and drawn as one line. One that now points at another table is
 *   removed and added.
 *
 * @typedef {object} RelationChange
 * @property {import('./model.js').ForeignKey} before
 * @property {import('./model.js').ForeignKey} after
 * @property {string[]} what  Each change as "old → new".
 * @property {{removed: import('./model.js').Index[], added: import('./model.js').Index[]}} indexes
 * @property {string} [renamedFrom]  The table's name in the base, when a migration renamed it
 *                                   (ALTER TABLE ... RENAME TO); see applyRenames().
 * @property {string[]} notes  Human readable descriptions of what changed.
 *
 * @typedef {object} OthersDiff
 * @property {import('./model.js').OtherObject[]} added
 * @property {import('./model.js').OtherObject[]} removed
 * @property {import('./model.js').OtherObject[]} changed
 *
 * @typedef {object} SchemaDiff
 * @property {Map<string, TableDiff>} tables  Keyed by lower-cased table name; only tables that changed.
 * @property {OthersDiff} others             Objects the diagram does not draw.
 * @property {boolean} hasChanges
 */

/**
 * Everything that makes a relationship line look different: the target,
 * both ends and the referential actions. The columns are not part of it.
 * @param {import('./model.js').Table} table
 * @param {import('./model.js').ForeignKey} fk
 */
export function lineSignature(table, fk) {
  const ends = relationEnds(table, fk);
  return [fk.refTable, ends.parent, ends.child, fk.onDelete, fk.onUpdate].join('|').toLowerCase();
}

/** @param {import('./model.js').ForeignKey} fk */
function columnsSignature(fk) {
  return `${fk.columns.join(',')}>${fk.refColumns.join(',')}`.toLowerCase();
}

/**
 * @param {import('./model.js').Schema} before
 * @param {import('./model.js').Schema} after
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
      relations: { removed: [], added: [], changed: [] },
      indexes: { removed: [], added: [] },
      notes: [],
    };
    if (b && !a) {
      td.status = 'removed';
      for (const c of b.columns) td.columns.set(c.name.toLowerCase(), { status: 'removed', changed: {} });
      td.relations.removed.push(...b.foreignKeys);
      td.indexes.removed.push(...b.indexes);
      td.notes.push('table removed');
    } else if (a && !b) {
      td.status = 'added';
      for (const c of a.columns) td.columns.set(c.name.toLowerCase(), { status: 'added', changed: {} });
      td.relations.added.push(...a.foreignKeys);
      td.indexes.added.push(...a.indexes);
      td.notes.push('table added');
    } else if (a && b) {
      if (b.renamedFrom) {
        td.renamedFrom = b.renamedFrom;
        td.notes.push(`table renamed from ${b.renamedFrom}`);
      }
      diffColumns(b, a, td);
      diffRelations(b, a, td);
      diffIndexes(b, a, td);
      if (td.notes.length === 0) continue;
    }
    tables.set(key, td);
  }
  const others = diffOthers(before.others, after.others);
  return {
    tables,
    others,
    hasChanges: tables.size > 0 || others.added.length + others.removed.length + others.changed.length > 0,
  };
}

/**
 * @param {import('./model.js').Table} b
 * @param {import('./model.js').Table} a
 * @param {TableDiff} td
 */
function diffColumns(b, a, td) {
  const removed = [];
  const added = [];
  for (const bc of b.columns) {
    const ac = a.columns.find((c) => eqName(c.name, bc.name));
    if (!ac) {
      td.columns.set(bc.name.toLowerCase(), { status: 'removed', changed: {} });
      removed.push(bc);
      continue;
    }
    const changed = {};
    const what = [];
    if (bc.type !== ac.type) {
      changed.type = true;
      what.push(`type ${bc.type || '—'} → ${ac.type || '—'}`);
    }
    if (bc.notNull !== ac.notNull) {
      changed.notNull = true;
      what.push(ac.notNull ? 'NULL → NOT NULL' : 'NOT NULL → NULL');
    }
    if (bc.default !== ac.default) {
      changed.default = true;
      what.push(`default ${bc.default ?? '—'} → ${ac.default ?? '—'}`);
    }
    const bk = keySignature(b, bc);
    const ak = keySignature(a, ac);
    if (bk !== ak) {
      changed.keys = true;
      what.push(`keys ${bk || '—'} → ${ak || '—'}`);
    }
    if (what.length > 0) {
      td.columns.set(bc.name.toLowerCase(), { status: 'changed', changed });
      td.notes.push(`column ${ac.name}: ${what.join('; ')}`);
    }
  }
  for (const ac of a.columns) {
    if (!b.columns.some((c) => eqName(c.name, ac.name))) {
      td.columns.set(ac.name.toLowerCase(), { status: 'added', changed: {} });
      added.push(ac);
    }
  }
  for (const r of removed) td.notes.push(`column ${r.name} removed`);
  for (const c of added) td.notes.push(`column ${c.name} added`);
}

/**
 * @param {import('./model.js').Table} b
 * @param {import('./model.js').Table} a
 * @param {TableDiff} td
 */
function diffRelations(b, a, td) {
  const full = (t, fk) => `${lineSignature(t, fk)}#${columnsSignature(fk)}`;
  const removed = [...b.foreignKeys];
  const added = [...a.foreignKeys];
  /** @param {(o: any, n: any) => boolean} match */
  const take = (match) => {
    const pairs = [];
    for (let i = 0; i < removed.length; i++) {
      const j = added.findIndex((n) => match(removed[i], n));
      if (j < 0) continue;
      pairs.push({ before: removed[i], after: added[j] });
      removed.splice(i, 1);
      added.splice(j, 1);
      i -= 1;
    }
    return pairs;
  };
  const cols = (fk) => fk.columns.map((c) => c.toLowerCase()).join(',');
  const sameTable = (o, n) => eqName(o.refTable, n.refTable);
  // Unchanged; then, between the same two tables, the same columns first and
  // any other foreign key after that.
  take((o, n) => full(b, o) === full(a, n));
  const changed = [
    ...take((o, n) => sameTable(o, n) && cols(o) === cols(n)),
    ...take((o, n) => sameTable(o, n)),
  ];
  td.relations.removed = removed;
  td.relations.added = added;
  td.relations.changed = changed.map(({ before, after }) => ({ before, after, what: relationChanges(b, before, a, after) }));

  const desc = (fk) => `(${fk.columns.join(', ')}) → ${fk.refTable}`;
  for (const c of td.relations.changed) td.notes.push(`foreign key ${desc(c.after)}: ${c.what.join('; ')}`);
  for (const old of removed) {
    const repl = added.find((n) => cols(n) === cols(old));
    td.notes.push(repl ? `foreign key (${old.columns.join(', ')}): now references ${repl.refTable}` : `foreign key ${desc(old)} removed`);
  }
  for (const fk of added) {
    if (!removed.some((o) => cols(o) === cols(fk))) td.notes.push(`foreign key ${desc(fk)} added`);
  }
}

/**
 * What changed in a relationship that still connects the same two tables,
 * each as "old → new".
 * @param {import('./model.js').Table} b
 * @param {import('./model.js').ForeignKey} o
 * @param {import('./model.js').Table} a
 * @param {import('./model.js').ForeignKey} n
 * @returns {string[]}
 */
export function relationChanges(b, o, a, n) {
  const what = [];
  const list = (x) => x.join(', ');
  const columnsChanged = list(o.columns).toLowerCase() !== list(n.columns).toLowerCase();
  if (columnsChanged) what.push(`(${list(o.columns)}) → (${list(n.columns)})`);
  // When the referencing columns changed, the referenced ones usually changed with them.
  if (!columnsChanged && list(o.refColumns).toLowerCase() !== list(n.refColumns).toLowerCase()) {
    what.push(`${n.refTable}(${list(o.refColumns)}) → ${n.refTable}(${list(n.refColumns)})`);
  }
  if (o.onDelete !== n.onDelete) what.push(`ON DELETE ${o.onDelete} → ${n.onDelete}`);
  if (o.onUpdate !== n.onUpdate) what.push(`ON UPDATE ${o.onUpdate} → ${n.onUpdate}`);
  const be = relationEnds(b, o);
  const ae = relationEnds(a, n);
  // Multiplicity of each end that changed: how many parent rows per child row
  // ("to <parent>") and how many child rows per parent row ("from <child>").
  if (be.parent !== ae.parent) what.push(`to ${n.refTable} ${MULTIPLICITY[be.parent]} → ${MULTIPLICITY[ae.parent]}`);
  if (be.child !== ae.child) what.push(`from ${a.name} ${MULTIPLICITY[be.child]} → ${MULTIPLICITY[ae.child]}`);
  return what;
}

/**
 * @param {import('./model.js').Index} idx
 */
export function indexSignature(idx) {
  const target = idx.columns ? idx.columns.join(',').toLowerCase() : `expr:${idx.definition.replace(/\s+/g, ' ')}`;
  return `${idx.unique ? 'u' : 'i'}|${idx.partial ? `p:${idx.definition}` : ''}|${target}`;
}

/** @param {import('./model.js').Index} idx */
export function describeIndex(idx) {
  const kind = idx.unique ? 'unique index' : 'index';
  const what = idx.columns ? `(${idx.columns.join(', ')})` : idx.name;
  return `${idx.partial ? 'partial ' : ''}${kind} ${what}`;
}

/**
 * @param {import('./model.js').Table} b
 * @param {import('./model.js').Table} a
 * @param {TableDiff} td
 */
function diffIndexes(b, a, td) {
  const bs = new Set(b.indexes.map(indexSignature));
  const as = new Set(a.indexes.map(indexSignature));
  td.indexes.removed = b.indexes.filter((i) => !as.has(indexSignature(i)));
  td.indexes.added = a.indexes.filter((i) => !bs.has(indexSignature(i)));
  for (const i of td.indexes.removed) td.notes.push(`${describeIndex(i)} removed`);
  for (const i of td.indexes.added) td.notes.push(`${describeIndex(i)} added`);
}

/**
 * Applies table renames to the base schema, so a renamed table is compared
 * with itself and foreign keys that point at it keep pointing at it.
 *
 * @param {import('./model.js').Schema} before
 * @param {{from: string, to: string}[]} renames  From effectiveRenames().
 * @returns {import('./model.js').Schema}
 */
export function applyRenames(before, renames) {
  if (renames.length === 0) return before;
  const rename = (name) => renames.find((r) => eqName(r.from, name))?.to ?? name;
  const tables = new Map();
  for (const t of before.tables.values()) {
    const name = rename(t.name);
    tables.set(name, {
      ...t,
      name,
      renamedFrom: name === t.name ? undefined : t.name,
      foreignKeys: t.foreignKeys.map((fk) => ({ ...fk, refTable: rename(fk.refTable) })),
    });
  }
  const sorted = new Map([...tables.entries()].sort((a, b) => compareNames(a[0], b[0])));
  return { ...before, tables: sorted, others: before.others.map((o) => ({ ...o, table: o.table && rename(o.table) })) };
}

/**
 * @param {import('./model.js').OtherObject[]} before
 * @param {import('./model.js').OtherObject[]} after
 * @returns {OthersDiff}
 */
function diffOthers(before, after) {
  const key = (o) => `${o.kind}|${o.table ?? ''}|${o.name}`.toLowerCase();
  const bm = new Map(before.map((o) => [key(o), o]));
  const am = new Map(after.map((o) => [key(o), o]));
  return {
    added: after.filter((o) => !bm.has(key(o))),
    removed: before.filter((o) => !am.has(key(o))),
    changed: after.filter((o) => bm.has(key(o)) && bm.get(key(o)).definition !== o.definition),
  };
}
