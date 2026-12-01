import { DatabaseSync, type SQLOutputValue } from 'node:sqlite'
import {
  DIALECT,
  FIRST_SEQUENCE,
  OTHER_KIND,
  PAREN_PADDING,
  QUOTED_IDENTIFIER,
  SINGLE_COLUMN_KEY,
  SQLITE_FILE_KEYWORD,
  SQLITE_FILE_WRITE,
  SQLITE_FLAG_ON,
  SQLITE_HIDDEN,
  SQLITE_INDEX_ORIGIN,
  SQLITE_INDEX_WHERE,
  SQLITE_LEADING_FILLER,
  SQLITE_ROWID_TYPE,
  SQLITE_TABLE_TYPE,
  STRING_LITERAL,
  TRAILING_SEMICOLON,
  WHITESPACE_RUN,
} from './const.ts'
import { MigrationError } from './migrationError.ts'
import { isSameName, useDialect } from './name.ts'
import { buildSchema, normalizeAction, normalizeType } from './schema.ts'
import { collapseWhitespace, findChecks, matchParen } from './sql.ts'
import type {
  Column,
  ForeignKey,
  Index,
  IndexParts,
  MigrationFile,
  OtherObject,
  SqliteForeignKey,
  SqliteQueries,
  SqliteTable,
  SqliteTableEntry,
} from './type.ts'

type Row = Record<string, SQLOutputValue>

/**
 * Applies migrations, in order, to an empty in-memory SQLite database and
 * reads the schema.
 */
export const loadSqlite = async (files: readonly MigrationFile[]) => {
  const db = new DatabaseSync(':memory:', {
    // Match the defaults of the sqlite3 command line shell, which migrations
    // are usually written against.
    enableForeignKeyConstraints: false,
    enableDoubleQuotedStringLiterals: true,
  })

  try {
    for (const file of files) {
      try {
        applySql(db, file.sql)
      } catch (err) {
        throw new MigrationError(file.name, err instanceof Error ? err.message : String(err))
      }
    }

    return readSqlite(db)
  } finally {
    db.close()
  }
}

/**
 * Runs a migration but refuses ATTACH and VACUUM INTO, which would write files
 * on the runner outside the in-memory database. node:sqlite in Node 22 has no
 * authorizer or limits, so each statement is checked before it runs.
 */
const applySql = (db: DatabaseSync, sql: string) => {
  // SQL keywords cannot be escaped, so text that never spells them runs whole.
  if (!SQLITE_FILE_KEYWORD.test(sql)) {
    db.exec(sql)
    return
  }

  let rest = sql.replace(SQLITE_LEADING_FILLER, '')
  while (rest.length > 0) {
    // SQLite's own parser finds where the first statement ends, so no quoting trick can hide one.
    const statement = db.prepare(rest).sourceSQL
    if (SQLITE_FILE_WRITE.test(statement)) {
      throw new Error(
        'ATTACH and VACUUM INTO are not allowed: migrations run in an in-memory database.',
      )
    }

    db.exec(statement)
    rest = rest.slice(statement.length).replace(SQLITE_LEADING_FILLER, '')
  }
}

const readSqlite = (db: DatabaseSync) => {
  useDialect(DIALECT.SQLITE)
  const queries = prepareQueries(db)
  const entries = db
    .prepare(
      "SELECT name, type, wr FROM pragma_table_list WHERE schema = 'main' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'",
    )
    .all()
    .map(
      (r): SqliteTableEntry => ({
        name: String(r.name),
        type: String(r.type),
        isWithoutRowid: isFlagOn(r.wr),
      }),
    )

  // Views are read from sqlite_schema below, and shadow tables belong to virtual tables.
  const virtualTables = entries
    .filter((entry) => entry.type === SQLITE_TABLE_TYPE.VIRTUAL)
    .map(
      (entry): OtherObject => ({
        kind: OTHER_KIND.VIRTUAL_TABLE,
        name: entry.name,
        table: null,
        definition: findSql(queries, entry.name) ?? '',
      }),
    )
  const readings = entries
    .filter((entry) => entry.type === SQLITE_TABLE_TYPE.TABLE)
    .map((entry) => readTable(queries, entry))
  const tables = resolveForeignKeys(readings.map((reading) => reading.table))
  const others = [
    ...virtualTables,
    ...readings.flatMap((reading) => reading.others),
    ...readViews(db),
    ...readTriggers(db),
  ]

  return buildSchema(DIALECT.SQLITE, tables, others)
}

const prepareQueries = (db: DatabaseSync) =>
  ({
    sqlOf: db.prepare('SELECT sql FROM sqlite_schema WHERE name = ?'),
    tableInfo: db.prepare('SELECT * FROM pragma_table_xinfo(?)'),
    foreignKeyList: db.prepare('SELECT * FROM pragma_foreign_key_list(?)'),
    indexList: db.prepare('SELECT * FROM pragma_index_list(?)'),
    indexInfo: db.prepare('SELECT * FROM pragma_index_info(?) ORDER BY seqno'),
  }) satisfies SqliteQueries

/** The CREATE statement of an object; null for an index SQLite made for a constraint. */
const findSql = (queries: SqliteQueries, name: string) => {
  const sql = queries.sqlOf.get(name)?.sql
  return sql === null || sql === undefined ? null : String(sql)
}

const readTable = (queries: SqliteQueries, entry: SqliteTableEntry) => {
  const info: Row[] = queries.tableInfo.all(entry.name)
  const generatedColumns = info
    .filter((r) => isGeneratedColumn(Number(r.hidden)))
    .map(
      (r): OtherObject => ({
        kind: OTHER_KIND.GENERATED_COLUMN,
        name: `${entry.name}.${r.name}`,
        table: entry.name,
        definition: normalizeType(r.type),
      }),
    )
  const checks = findChecks(findSql(queries, entry.name) ?? '').map(
    (check): OtherObject => ({
      kind: OTHER_KIND.CHECK,
      name: `${entry.name}: CHECK (${check})`,
      table: entry.name,
      definition: check,
    }),
  )
  const table = {
    name: entry.name,
    columns: readColumns(info, entry),
    indexes: readIndexes(queries, entry.name),
    foreignKeys: readForeignKeys(queries, entry.name),
  } satisfies SqliteTable

  return { table, others: [...generatedColumns, ...checks] }
}

const isGeneratedColumn = (hidden: number) =>
  hidden === SQLITE_HIDDEN.VIRTUAL_GENERATED || hidden === SQLITE_HIDDEN.STORED_GENERATED

const isFlagOn = (value: SQLOutputValue | undefined) => Number(value) === SQLITE_FLAG_ON

const readColumns = (info: readonly Row[], entry: SqliteTableEntry) => {
  const keyColumnCount = info.filter((r) => Number(r.pk) > 0).length

  return info
    .filter((r) => Number(r.hidden) === SQLITE_HIDDEN.NORMAL)
    .map(
      (r): Column => ({
        name: String(r.name),
        type: normalizeType(r.type),
        // SQLite reports these as nullable, but they can never hold NULL: an
        // INTEGER PRIMARY KEY is the rowid, and WITHOUT ROWID tables enforce
        // NOT NULL on their primary key. Other primary key columns of ordinary
        // tables really accept NULL in SQLite, so they stay nullable.
        notNull:
          isFlagOn(r.notnull) ||
          (Number(r.pk) > 0 &&
            (entry.isWithoutRowid ||
              (keyColumnCount === SINGLE_COLUMN_KEY &&
                String(r.type).trim().toUpperCase() === SQLITE_ROWID_TYPE))),
        pk: Number(r.pk),
        default: r.dflt_value === null ? null : String(r.dflt_value),
      }),
    )
}

const readIndexes = (queries: SqliteQueries, tableName: string) =>
  queries.indexList
    .all(tableName)
    .filter((idx) => idx.origin !== SQLITE_INDEX_ORIGIN.PRIMARY_KEY)
    .map((idx): Index => {
      const indexName = String(idx.name)
      const keyColumns = queries.indexInfo
        .all(indexName)
        .map((r) => (r.name === null ? null : String(r.name)))
      const columns = keyColumns.flatMap((c) => (c === null ? [] : [c]))
      const sql = findSql(queries, indexName)
      const parts =
        sql === null ? { keys: keyColumns.join(', '), where: null } : parseIndexParts(sql)
      const isUnique = isFlagOn(idx.unique)

      return {
        name: indexName,
        columns: columns.length === keyColumns.length ? columns : null,
        unique: isUnique,
        partial: isFlagOn(idx.partial),
        definition: sql ?? `UNIQUE (${keyColumns.join(', ')})`,
        keys: parts.keys,
        where: parts.where,
        // What the index does, without its name: an index renamed, or a
        // UNIQUE constraint replaced by a unique index on the same columns,
        // is the same index.
        signature: `${isUnique ? 'unique' : 'index'} (${toSqlKey(parts.keys)})${parts.where ? ` where ${toSqlKey(parts.where)}` : ''}`,
      }
    })

/** The key list and WHERE clause of a CREATE INDEX statement. */
const parseIndexParts = (sql: string): IndexParts => {
  const open = sql.indexOf('(')
  if (open < 0) {
    return { keys: '', where: null }
  }

  const close = matchParen(sql, open)
  const where = SQLITE_INDEX_WHERE.exec(sql.slice(close + 1))?.[1]

  return {
    keys: collapseWhitespace(sql.slice(open + 1, close)),
    where: where === undefined ? null : collapseWhitespace(where).replace(TRAILING_SEMICOLON, ''),
  }
}

/**
 * SQL text in a form where spelling that SQLite ignores does not count:
 * whitespace collapsed and, outside string literals, identifiers unquoted and
 * case folded.
 */
const toSqlKey = (text: string) =>
  text
    .replace(WHITESPACE_RUN, ' ')
    .split(STRING_LITERAL)
    // split keeps the captured string literals at the odd positions.
    .map((part, i) =>
      i % 2 ? part : unquoteIdentifiers(part).toLowerCase().replace(PAREN_PADDING, '$1'),
    )
    .join('')
    .trim()

const unquoteIdentifiers = (text: string) =>
  text.replace(
    QUOTED_IDENTIFIER,
    (_, double?: string, backtick?: string, bracket?: string) =>
      double?.replaceAll('""', '"') ?? backtick?.replaceAll('``', '`') ?? bracket ?? '',
  )

const readForeignKeys = (queries: SqliteQueries, tableName: string) => {
  const rows: Row[] = queries.foreignKeyList.all(tableName)

  return rows
    .filter((r) => Number(r.seq) === FIRST_SEQUENCE)
    .map((first): SqliteForeignKey => {
      const parts = rows
        .filter((r) => Number(r.id) === Number(first.id))
        .sort((a, b) => Number(a.seq) - Number(b.seq))

      return {
        columns: parts.map((r) => String(r.from)),
        refTable: String(first.table),
        to: parts.map((r) => (r.to === null ? null : String(r.to))),
        onDelete: normalizeAction(first.on_delete),
        onUpdate: normalizeAction(first.on_update),
      }
    })
}

/**
 * Resolves referenced table names (identifiers are case-insensitive) and
 * implicit references to the parent's primary key.
 */
const resolveForeignKeys = (tables: readonly SqliteTable[]) =>
  tables.map((table) => ({
    ...table,
    foreignKeys: table.foreignKeys.map((fk): ForeignKey => {
      const parent = tables.find((t) => isSameName(t.name, fk.refTable))

      return {
        name: null,
        columns: fk.columns,
        refTable: parent ? parent.name : fk.refTable,
        refColumns: resolveReferencedColumns(fk, parent),
        onDelete: fk.onDelete,
        onUpdate: fk.onUpdate,
      }
    }),
  }))

const resolveReferencedColumns = (fk: SqliteForeignKey, parent: SqliteTable | undefined) => {
  if (fk.to.every((c) => c === null)) {
    // References the parent's primary key; unknown when the parent does not exist.
    return (parent?.columns ?? [])
      .filter((c) => c.pk > 0)
      .sort((a, b) => a.pk - b.pk)
      .map((c) => c.name)
  }

  return fk.columns.map((column, i) => {
    const to = fk.to[i]
    if (to === null || to === undefined) {
      return column
    }

    return parent?.columns.find((c) => isSameName(c.name, to))?.name ?? to
  })
}

const readViews = (db: DatabaseSync) =>
  db
    .prepare("SELECT name, sql FROM sqlite_schema WHERE type = 'view'")
    .all()
    .map(
      (r): OtherObject => ({
        kind: OTHER_KIND.VIEW,
        name: String(r.name),
        table: null,
        definition: String(r.sql ?? ''),
      }),
    )

const readTriggers = (db: DatabaseSync) =>
  db
    .prepare("SELECT name, tbl_name, sql FROM sqlite_schema WHERE type = 'trigger'")
    .all()
    .map(
      (r): OtherObject => ({
        kind: OTHER_KIND.TRIGGER,
        name: String(r.name),
        table: String(r.tbl_name),
        definition: String(r.sql ?? ''),
      }),
    )
