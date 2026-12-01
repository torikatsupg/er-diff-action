/**
 * The common shape every dialect reads its schema into. The diff, the diagram
 * and the comment only see this shape, so adding a database means adding a
 * reader in src/dialects/ and nothing else.
 *
 * @typedef {object} Column
 * @property {string} name
 * @property {string} type     Declared type as the database reports it, normalized.
 * @property {boolean} notNull
 * @property {number} pk       1-based position in the primary key, 0 when not part of it.
 * @property {string|null} default Default expression, or null.
 *
 * @typedef {'NO ACTION'|'RESTRICT'|'CASCADE'|'SET NULL'|'SET DEFAULT'} Action
 *
 * @typedef {object} ForeignKey
 * @property {string|null} name    Constraint name when the database has one.
 * @property {string[]} columns     Referencing columns.
 * @property {string} refTable      Referenced table.
 * @property {string[]} refColumns  Referenced columns.
 * @property {Action} onDelete
 * @property {Action} onUpdate
 *
 * @typedef {object} Index
 * @property {string} name
 * @property {string[]|null} columns  Null for an expression index.
 * @property {boolean} unique
 * @property {boolean} partial
 * @property {string} definition      Used to tell expression indexes apart.
 *
 * @typedef {object} Table
 * @property {string} name
 * @property {Column[]} columns
 * @property {ForeignKey[]} foreignKeys
 * @property {Index[]} indexes        Excluding the primary key's own index.
 * @property {string[][]} uniques     Column sets known to be unique: the primary key
 *                                    and non-partial unique indexes or constraints.
 *
 * @typedef {'view'|'materialized view'|'trigger'|'check constraint'|'generated column'|'virtual table'} OtherKind
 *
 * @typedef {object} OtherObject  Something the diagram does not draw in v1.
 * @property {OtherKind} kind
 * @property {string} name
 * @property {string|null} table
 * @property {string} definition
 *
 * @typedef {object} Schema
 * @property {string} dialect
 * @property {Map<string, Table>} tables  Keyed by table name, in name order.
 * @property {OtherObject[]} others
 */

export const ACTIONS = ['NO ACTION', 'RESTRICT', 'CASCADE', 'SET NULL', 'SET DEFAULT'];

/** Raised when a migration file cannot be applied. */
export class MigrationError extends Error {
  /**
   * @param {string} file
   * @param {string} message
   */
  constructor(file, message) {
    super(`Failed to apply migration ${file}: ${message}`);
    this.name = 'MigrationError';
    this.file = file;
    this.detail = message;
  }
}

/**
 * Builds a Schema from tables read by a dialect: sorts everything so the
 * result does not depend on the order the database returned it in, and
 * derives the unique column sets.
 *
 * @param {string} dialect
 * @param {Omit<Table, 'uniques'>[]} tables
 * @param {OtherObject[]} others
 * @returns {Schema}
 */
export function buildSchema(dialect, tables, others) {
  const sorted = [...tables].sort((a, b) => compareNames(a.name, b.name));
  /** @type {Map<string, Table>} */
  const map = new Map();
  for (const t of sorted) {
    const pk = t.columns
      .filter((c) => c.pk > 0)
      .sort((a, b) => a.pk - b.pk)
      .map((c) => c.name);
    const indexes = [...t.indexes].sort((a, b) => compareNames(indexSortKey(a), indexSortKey(b)));
    /** @type {string[][]} */
    const uniques = pk.length > 0 ? [pk] : [];
    for (const idx of indexes) {
      if (!idx.unique || idx.partial || !idx.columns) continue;
      if (!uniques.some((u) => sameSet(u, idx.columns))) uniques.push(idx.columns);
    }
    const foreignKeys = [...t.foreignKeys].sort((a, b) =>
      compareNames(`${a.columns.join(',')}|${a.refTable}`.toLowerCase(), `${b.columns.join(',')}|${b.refTable}`.toLowerCase()),
    );
    map.set(t.name, { ...t, foreignKeys, indexes, uniques });
  }
  const sortedOthers = [...others].sort((a, b) =>
    compareNames(`${a.kind}|${a.table ?? ''}|${a.name}`, `${b.kind}|${b.table ?? ''}|${b.name}`),
  );
  return { dialect, tables: map, others: sortedOthers };
}

/** @param {Index} idx */
function indexSortKey(idx) {
  return `${idx.unique ? 0 : 1}|${idx.columns ? idx.columns.join(',').toLowerCase() : `~${idx.definition}`}`;
}

/** @param {string} dialect */
export function emptySchema(dialect = 'sqlite') {
  return { dialect, tables: new Map(), others: [] };
}

/** @param {unknown} type */
export function normalizeType(type) {
  return String(type ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/\s*\(\s*/g, '(')
    .replace(/\s*,\s*/g, ',')
    .replace(/\s*\)/g, ')')
    .toUpperCase();
}

/** Code unit comparison, so the order does not depend on the locale. */
export function compareNames(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * @param {string} a
 * @param {string} b
 */
export function eqName(a, b) {
  return a.toLowerCase() === b.toLowerCase();
}

/**
 * @param {Map<string, Table>} tables
 * @param {string} name
 */
export function findTable(tables, name) {
  return tables.get(name) ?? [...tables.values()].find((t) => eqName(t.name, name));
}

/**
 * @param {string[]} a
 * @param {string[]} b
 */
export function sameSet(a, b) {
  if (a.length !== b.length) return false;
  const lower = new Set(a.map((x) => x.toLowerCase()));
  return b.every((x) => lower.has(x.toLowerCase()));
}

/** @param {unknown} value */
export function normalizeAction(value) {
  const v = String(value ?? '').trim().toUpperCase();
  return /** @type {Action} */ (ACTIONS.includes(v) ? v : 'NO ACTION');
}
