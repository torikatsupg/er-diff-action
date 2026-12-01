import { DatabaseSync } from 'node:sqlite';
import { buildSchema, findTable, eqName, MigrationError, normalizeAction, normalizeType } from '../model.js';

/**
 * Applies migrations, in order, to an empty in-memory SQLite database and
 * reads the schema.
 *
 * @param {{name: string, sql: string}[]} files
 * @returns {Promise<import('../model.js').Schema>}
 */
export async function loadSqlite(files) {
  const db = new DatabaseSync(':memory:', {
    // Match the defaults of the sqlite3 command line shell, which migrations
    // are usually written against.
    enableForeignKeyConstraints: false,
    enableDoubleQuotedStringLiterals: true,
  });
  try {
    for (const file of files) {
      try {
        db.exec(file.sql);
      } catch (err) {
        throw new MigrationError(file.name, err.message);
      }
    }
    return readSqlite(db);
  } finally {
    db.close();
  }
}

/**
 * @param {DatabaseSync} db
 * @returns {import('../model.js').Schema}
 */
export function readSqlite(db) {
  const list = db
    .prepare("SELECT name, type FROM pragma_table_list WHERE schema = 'main' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'")
    .all()
    .map((r) => ({ name: String(r.name), type: String(r.type) }));
  const sqlOf = db.prepare('SELECT sql FROM sqlite_schema WHERE name = ?');
  const tableInfo = db.prepare('SELECT * FROM pragma_table_xinfo(?)');
  const fkList = db.prepare('SELECT * FROM pragma_foreign_key_list(?)');
  const indexList = db.prepare('SELECT * FROM pragma_index_list(?)');
  const indexInfo = db.prepare('SELECT * FROM pragma_index_info(?) ORDER BY seqno');

  /** @type {import('../model.js').OtherObject[]} */
  const others = [];
  const raw = [];
  for (const { name, type } of list) {
    if (type === 'virtual') {
      others.push({ kind: 'virtual table', name, table: null, definition: String(sqlOf.get(name)?.sql ?? '') });
      continue;
    }
    if (type !== 'table') continue; // views are read below; shadow tables belong to virtual tables

    const columns = [];
    for (const r of tableInfo.all(name)) {
      const hidden = Number(r.hidden);
      if (hidden === 2 || hidden === 3) {
        others.push({ kind: 'generated column', name: `${name}.${r.name}`, table: name, definition: normalizeType(r.type) });
        continue;
      }
      if (hidden !== 0) continue;
      columns.push({
        name: String(r.name),
        type: normalizeType(r.type),
        // SQLite lets some primary key columns hold NULL for historical reasons;
        // treat them as NOT NULL like every other database does.
        notNull: Number(r.notnull) === 1 || Number(r.pk) > 0,
        pk: Number(r.pk),
        default: r.dflt_value == null ? null : String(r.dflt_value),
      });
    }

    const indexes = [];
    for (const idx of indexList.all(name)) {
      if (idx.origin === 'pk') continue;
      const cols = indexInfo.all(idx.name).map((r) => (r.name == null ? null : String(r.name)));
      const expression = cols.some((c) => c == null);
      indexes.push({
        name: String(idx.name),
        columns: expression ? null : /** @type {string[]} */ (cols),
        unique: Number(idx.unique) === 1,
        partial: Number(idx.partial) === 1,
        definition: String(sqlOf.get(idx.name)?.sql ?? `UNIQUE (${cols.join(', ')})`),
      });
    }

    /** @type {Map<number, any>} */
    const fkById = new Map();
    for (const r of fkList.all(name)) {
      const id = Number(r.id);
      let fk = fkById.get(id);
      if (!fk) {
        fk = { columns: [], refTable: String(r.table), to: [], onDelete: normalizeAction(r.on_delete), onUpdate: normalizeAction(r.on_update) };
        fkById.set(id, fk);
      }
      fk.columns[Number(r.seq)] = String(r.from);
      fk.to[Number(r.seq)] = r.to == null ? null : String(r.to);
    }
    const tableSql = String(sqlOf.get(name)?.sql ?? '');
    for (const check of findChecks(tableSql)) {
      others.push({ kind: 'check constraint', name: `${name}: CHECK (${check})`, table: name, definition: check });
    }
    raw.push({ name, columns, indexes, fks: [...fkById.values()] });
  }

  // Resolve referenced table names (identifiers are case-insensitive) and
  // implicit references to the parent's primary key.
  const byName = new Map(raw.map((t) => [t.name, t]));
  const tables = raw.map((t) => ({
    name: t.name,
    columns: t.columns,
    indexes: t.indexes,
    foreignKeys: t.fks.map((fk) => {
      const parent = findTable(byName, fk.refTable);
      let refColumns;
      if (fk.to.every((c) => c == null)) {
        // References the parent's primary key; unknown when the parent does not exist.
        refColumns = (parent?.columns ?? [])
          .filter((c) => c.pk > 0)
          .sort((a, b) => a.pk - b.pk)
          .map((c) => c.name);
      } else {
        refColumns = fk.to.map((c, i) => {
          if (c == null) return fk.columns[i];
          return parent?.columns.find((pc) => eqName(pc.name, c))?.name ?? c;
        });
      }
      return {
        name: null,
        columns: fk.columns,
        refTable: parent ? parent.name : fk.refTable,
        refColumns,
        onDelete: fk.onDelete,
        onUpdate: fk.onUpdate,
      };
    }),
  }));

  for (const r of db.prepare("SELECT type, name, tbl_name, sql FROM sqlite_schema WHERE type IN ('view', 'trigger')").all()) {
    others.push({
      kind: r.type === 'view' ? 'view' : 'trigger',
      name: String(r.name),
      table: r.type === 'trigger' ? String(r.tbl_name) : null,
      definition: String(r.sql ?? ''),
    });
  }
  return buildSchema('sqlite', tables, others);
}

/**
 * Finds the expressions of CHECK constraints in a CREATE TABLE statement,
 * skipping string literals, quoted identifiers and comments.
 *
 * @param {string} sql
 * @returns {string[]}
 */
export function findChecks(sql) {
  const found = [];
  let i = 0;
  const n = sql.length;
  while (i < n) {
    const ch = sql[i];
    if (ch === "'" || ch === '"' || ch === '`') {
      i = skipQuoted(sql, i, ch);
    } else if (ch === '[') {
      const end = sql.indexOf(']', i + 1);
      i = end < 0 ? n : end + 1;
    } else if (ch === '-' && sql[i + 1] === '-') {
      const end = sql.indexOf('\n', i);
      i = end < 0 ? n : end + 1;
    } else if (ch === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end < 0 ? n : end + 2;
    } else if (/[A-Za-z_]/.test(ch)) {
      let j = i;
      while (j < n && /[A-Za-z0-9_$]/.test(sql[j])) j++;
      const word = sql.slice(i, j);
      i = j;
      if (word.toUpperCase() !== 'CHECK') continue;
      while (i < n && /\s/.test(sql[i])) i++;
      if (sql[i] !== '(') continue;
      const end = matchParen(sql, i);
      found.push(sql.slice(i + 1, end).replace(/\s+/g, ' ').trim());
      i = end + 1;
    } else {
      i++;
    }
  }
  return found;
}

function skipQuoted(sql, start, quote) {
  let i = start + 1;
  while (i < sql.length) {
    if (sql[i] === quote) {
      if (sql[i + 1] === quote) i += 2;
      else return i + 1;
    } else {
      i++;
    }
  }
  return sql.length;
}

function matchParen(sql, open) {
  let depth = 0;
  let i = open;
  while (i < sql.length) {
    const ch = sql[i];
    if (ch === "'" || ch === '"' || ch === '`') {
      i = skipQuoted(sql, i, ch);
      continue;
    }
    if (ch === '(') depth++;
    if (ch === ')') {
      depth--;
      if (depth === 0) return i;
    }
    i++;
  }
  return sql.length;
}
