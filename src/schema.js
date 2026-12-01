import { DatabaseSync } from 'node:sqlite';

/**
 * @typedef {object} Column
 * @property {string} name
 * @property {string} type     Declared type, normalized (upper case, single spaces).
 * @property {boolean} notNull Declared NOT NULL.
 * @property {number} pk       1-based position in the primary key, 0 when not part of it.
 * @property {string|null} default Default value expression as written, or null.
 *
 * @typedef {object} ForeignKey
 * @property {string[]} columns     Columns of the child (referencing) table.
 * @property {string} refTable      Referenced (parent) table.
 * @property {string[]} refColumns  Referenced columns (resolved to the parent's primary key when omitted).
 *
 * @typedef {object} Table
 * @property {string} name
 * @property {Column[]} columns
 * @property {ForeignKey[]} foreignKeys
 * @property {string[][]} uniques   Column sets known to be unique (primary key and non-partial unique indexes).
 *
 * @typedef {object} Schema
 * @property {Map<string, Table>} tables  Keyed by table name, in name order.
 */

/**
 * Builds a schema by running the given migrations, in order, against an empty
 * in-memory SQLite database.
 *
 * @param {{name: string, sql: string}[]} files
 * @returns {Schema}
 */
export function loadSchema(files) {
  const db = new DatabaseSync(':memory:', {
    // Match the defaults of the sqlite3 command line shell, which is what
    // migrations are usually written against.
    enableForeignKeyConstraints: false,
    enableDoubleQuotedStringLiterals: true,
  });
  try {
    for (const file of files) {
      try {
        db.exec(file.sql);
      } catch (err) {
        throw new Error(`Failed to apply migration ${file.name}: ${err.message}`, { cause: err });
      }
    }
    return readSchema(db);
  } finally {
    db.close();
  }
}

/**
 * @param {DatabaseSync} db
 * @returns {Schema}
 */
export function readSchema(db) {
  const names = db
    .prepare(
      "SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'",
    )
    .all()
    .map((r) => String(r.name))
    .sort(compareNames);

  const tableInfo = db.prepare('SELECT * FROM pragma_table_info(?)');
  const fkList = db.prepare('SELECT * FROM pragma_foreign_key_list(?)');
  const indexList = db.prepare('SELECT * FROM pragma_index_list(?)');
  const indexInfo = db.prepare('SELECT * FROM pragma_index_info(?) ORDER BY seqno');

  /** @type {Map<string, Table>} */
  const tables = new Map();
  for (const name of names) {
    const columns = tableInfo.all(name).map((r) => ({
      name: String(r.name),
      type: normalizeType(r.type),
      notNull: Number(r.notnull) === 1,
      pk: Number(r.pk),
      default: r.dflt_value == null ? null : String(r.dflt_value),
    }));

    /** @type {string[][]} */
    const uniques = [];
    const pkColumns = columns
      .filter((c) => c.pk > 0)
      .sort((a, b) => a.pk - b.pk)
      .map((c) => c.name);
    if (pkColumns.length > 0) uniques.push(pkColumns);
    for (const idx of indexList.all(name)) {
      if (Number(idx.unique) !== 1 || Number(idx.partial) === 1) continue;
      const cols = indexInfo.all(idx.name).map((r) => r.name);
      // Expression indexes have NULL column names; they do not make columns unique.
      if (cols.some((c) => c == null)) continue;
      const set = cols.map(String);
      if (!uniques.some((u) => sameSet(u, set))) uniques.push(set);
    }

    /** @type {Map<number, {columns: string[], refTable: string, to: (string|null)[]}>} */
    const fkById = new Map();
    for (const r of fkList.all(name)) {
      const id = Number(r.id);
      let fk = fkById.get(id);
      if (!fk) {
        fk = { columns: [], refTable: String(r.table), to: [] };
        fkById.set(id, fk);
      }
      fk.columns[Number(r.seq)] = String(r.from);
      fk.to[Number(r.seq)] = r.to == null ? null : String(r.to);
    }
    const rawFks = [...fkById.entries()].sort((a, b) => a[0] - b[0]).map((e) => e[1]);

    tables.set(name, { name, columns, foreignKeys: rawFks, uniques });
  }

  // Resolve referenced table names (SQLite identifiers are case-insensitive)
  // and implicit references to the parent's primary key.
  for (const table of tables.values()) {
    table.foreignKeys = table.foreignKeys.map((fk) => {
      const parent = findTable(tables, fk.refTable);
      const refTable = parent ? parent.name : fk.refTable;
      let refColumns;
      if (fk.to.every((c) => c == null) && parent) {
        refColumns = parent.columns
          .filter((c) => c.pk > 0)
          .sort((a, b) => a.pk - b.pk)
          .map((c) => c.name);
      } else {
        refColumns = fk.to.map((c, i) => {
          if (c == null) return fk.columns[i];
          const col = parent?.columns.find((pc) => eqName(pc.name, c));
          return col ? col.name : c;
        });
      }
      return { columns: fk.columns, refTable, refColumns };
    });
  }

  return { tables };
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

/** Byte-wise (code unit) comparison, so the order does not depend on the locale. */
export function compareNames(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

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

/** An empty schema, for a side where the migrations directory does not exist. */
export function emptySchema() {
  return { tables: new Map() };
}
