import { relationEnds, SYMBOL_LABELS } from './cardinality.js';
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
 * @property {{removed: import('./model.js').ForeignKey[], added: import('./model.js').ForeignKey[]}} relations
 *   Relationships that exist on one side only. A relationship is the same when
 *   it points at the same table with the same cardinality and ON DELETE /
 *   ON UPDATE; when only its columns changed it is the same line, and the
 *   change shows on the column rows.
 * @property {{removed: import('./model.js').Index[], added: import('./model.js').Index[]}} indexes
 * @property {string} [renamedFrom]  For an added table: a removed table with the same columns.
 * @property {string} [renamedTo]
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
      relations: { removed: [], added: [] },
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
      diffColumns(b, a, td);
      diffRelations(b, a, td);
      diffIndexes(b, a, td);
      if (td.notes.length === 0) continue;
    }
    tables.set(key, td);
  }
  findTableRenames(before, after, tables);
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
  const take = (match) => {
    for (let i = 0; i < removed.length; i++) {
      const j = added.findIndex((n) => match(removed[i], n));
      if (j >= 0) {
        const pair = [removed[i], added[j]];
        removed.splice(i, 1);
        added.splice(j, 1);
        i -= 1;
        if (columnsSignature(pair[0]) !== columnsSignature(pair[1])) {
          td.notes.push(
            `foreign key to ${pair[1].refTable} now uses (${pair[1].columns.join(', ')}) instead of (${pair[0].columns.join(', ')})`,
          );
        }
      }
    }
  };
  // Same relationship; then the same line with other columns.
  take((o, n) => full(b, o) === full(a, n));
  take((o, n) => lineSignature(b, o) === lineSignature(a, n));
  td.relations.removed = removed;
  td.relations.added = added;

  const cols = (fk) => fk.columns.map((c) => c.toLowerCase()).join(',');
  const desc = (fk) => `(${fk.columns.join(', ')}) → ${fk.refTable}`;
  for (const old of removed) {
    const repl = added.find((n) => cols(n) === cols(old));
    if (!repl) {
      td.notes.push(`foreign key ${desc(old)} removed`);
      continue;
    }
    const what = [];
    if (!eqName(old.refTable, repl.refTable)) what.push(`now references ${repl.refTable}`);
    if (old.onDelete !== repl.onDelete) what.push(`ON DELETE ${old.onDelete} → ${repl.onDelete}`);
    if (old.onUpdate !== repl.onUpdate) what.push(`ON UPDATE ${old.onUpdate} → ${repl.onUpdate}`);
    const be = relationEnds(b, old);
    const ae = relationEnds(a, repl);
    if (be.parent !== ae.parent || be.child !== ae.child) {
      const card = (e) => `${SYMBOL_LABELS[e.child]} to ${SYMBOL_LABELS[e.parent]}`;
      what.push(`${card(be)} → ${card(ae)}`);
    }
    td.notes.push(`foreign key (${old.columns.join(', ')}): ${what.join('; ')}`);
  }
  for (const fk of added) {
    if (!removed.some((o) => cols(o) === cols(fk))) td.notes.push(`foreign key ${desc(fk)} added`);
  }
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
 * A removed and an added table with the same columns may be a rename.
 * @param {import('./model.js').Schema} before
 * @param {import('./model.js').Schema} after
 * @param {Map<string, TableDiff>} tables
 */
function findTableRenames(before, after, tables) {
  const shape = (t) => t.columns.map((c) => `${c.name.toLowerCase()}:${c.type}`).join(',');
  const removed = [...tables.values()].filter((t) => t.status === 'removed').map((t) => findTable(before.tables, t.name));
  const added = [...tables.values()].filter((t) => t.status === 'added').map((t) => findTable(after.tables, t.name));
  for (const r of removed) {
    const candidates = added.filter((x) => shape(x) === shape(r));
    if (candidates.length !== 1) continue;
    if (removed.filter((x) => shape(x) === shape(candidates[0])).length !== 1) continue;
    const rd = tables.get(r.name.toLowerCase());
    const ad = tables.get(candidates[0].name.toLowerCase());
    rd.renamedTo = ad.name;
    ad.renamedFrom = rd.name;
    rd.notes[0] = `table removed (possibly renamed to ${ad.name})`;
    ad.notes[0] = `table added (possibly renamed from ${rd.name})`;
  }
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
