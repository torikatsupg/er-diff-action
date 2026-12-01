import { DatabaseSync, type SQLOutputValue } from 'node:sqlite'
import { always } from '../utils/function.ts'
import {
  DIALECT,
  FIRST_SEQUENCE,
  OTHER_KIND,
  PAREN_PADDING,
  QUOTED_IDENTIFIER,
  RENAME_KIND,
  SINGLE_COLUMN_KEY,
  SQL_CHAR,
  SQL_QUOTED,
  SQLITE_FILE_KEYWORD,
  SQLITE_FILE_WRITE,
  SQLITE_FLAG_ON,
  SQLITE_HIDDEN,
  SQLITE_INDEX_ORIGIN,
  SQLITE_INDEX_WHERE,
  SQLITE_LEADING_FILLER,
  SQLITE_PLAIN_NAME,
  SQLITE_RENAME_KEYWORD,
  SQLITE_ROWID_TYPE,
  SQLITE_SCHEMA_TYPE,
  SQLITE_TABLE_TYPE,
  TRAILING_SEMICOLON,
  WHITESPACE_RUN,
} from './const.ts'
import { MigrationError } from './migrationError.ts'
import { createNameRules } from './name.ts'
import { buildSchema, normalizeAction, normalizeType } from './schema.ts'
import { collapseWhitespace, findChecks, isLastNameQuoted, matchParen } from './sql.ts'
import type {
  Column,
  ColumnRename,
  FindRenames,
  ForeignKey,
  Index,
  IndexParts,
  MigrationFile,
  NameRules,
  OtherObject,
  RenameStep,
  SqliteForeignKey,
  SqliteQueries,
  SqliteTable,
  SqliteTableEntry,
} from './type.ts'

type Row = Record<string, SQLOutputValue>

/**
 * `steps` are the table and column renames (ALTER TABLE ... RENAME TO / RENAME
 * COLUMN) in the migrations named in `touched`, in order. SQLite splits a
 * migration into statements only on the schema the migrations before it built,
 * so the renames are found while the migrations run. The column renames that
 * `findRenames` gives for `schema` then run on the same database, so SQLite
 * rewrites the keys, foreign keys and indexes that use the columns
 * (applyRenames), and `renamed` is the schema read after them.
 */
export const loadSqlite = async (
  files: readonly MigrationFile[],
  touched: ReadonlySet<string> = new Set(),
  findRenames: FindRenames = always([]),
) => {
  const db = new DatabaseSync(':memory:', {
    // Match the defaults of the sqlite3 command line shell, which migrations
    // are usually written against.
    enableForeignKeyConstraints: false,
    enableDoubleQuotedStringLiterals: true,
  })

  try {
    const steps = files.flatMap((file) => {
      try {
        return applyMigration(db, file.sql, touched.has(file.name))
      } catch (err) {
        throw new MigrationError(file.name, err instanceof Error ? err.message : String(err))
      }
    })
    const schema = readSqlite(db)
    const renames = findRenames(schema)
    for (const rename of renames) {
      renameColumn(db, rename)
    }

    return { schema, renamed: renames.length === 0 ? schema : readSqlite(db), steps }
  } finally {
    db.close()
  }
}

/**
 * Runs a migration, and returns the renames it makes when the pull request
 * touched it. SQL keywords cannot be escaped, so text that never spells RENAME
 * renames nothing, and the columns are read only around a statement that does.
 */
const applyMigration = (db: DatabaseSync, sql: string, isTouched: boolean) => {
  if (!isTouched || !SQLITE_RENAME_KEYWORD.test(sql)) {
    applySql(db, sql)
    return []
  }

  return Array.from(
    runStatements(db, sql, (statement, execute) => {
      if (!SQLITE_RENAME_KEYWORD.test(statement)) {
        execute()
        return []
      }

      const before = listTableColumns(db)
      execute()
      const after = listTableColumns(db)

      return [...findRename(before, after), ...findColumnRename(before, after, statement)]
    }),
  ).flat()
}

const applySql = (db: DatabaseSync, sql: string) => {
  // SQL keywords cannot be escaped, so text that never spells ATTACH or VACUUM runs whole.
  if (!SQLITE_FILE_KEYWORD.test(sql)) {
    db.exec(sql)
    return
  }

  Array.from(runStatements(db, sql, (_statement, execute) => execute()))
}

/**
 * Runs a migration one statement at a time: `run` gets each statement and the
 * function that runs it, and what `run` returns is yielded. Refuses ATTACH and
 * VACUUM INTO, which would write files on the runner outside the in-memory
 * database. node:sqlite in Node 22 has no authorizer or limits, so each
 * statement is checked before it runs. SQLite's own parser finds where each
 * statement ends (sourceSQL), so no quoting trick can hide one.
 */
function* runStatements<T>(
  db: DatabaseSync,
  sql: string,
  run: (statement: string, execute: () => void) => T,
) {
  let rest = sql.replace(SQLITE_LEADING_FILLER, '')

  while (rest.length > 0) {
    const statement = db.prepare(rest).sourceSQL
    if (SQLITE_FILE_WRITE.test(statement)) {
      throw new Error(
        'ATTACH and VACUUM INTO are not allowed: migrations run in an in-memory database.',
      )
    }

    yield run(statement, () => db.exec(statement))
    rest = rest.slice(statement.length).replace(SQLITE_LEADING_FILLER, '')
  }
}

/** The columns of each table, in order, by table name. */
const listTableColumns = (db: DatabaseSync) =>
  db
    .prepare(
      `SELECT t.name AS tbl, c.name AS col FROM pragma_table_list t, pragma_table_xinfo(t.name, t.schema) c
       WHERE t.schema = 'main' AND t.type = 'table' AND c.hidden = ${SQLITE_HIDDEN.NORMAL} ORDER BY t.name, c.cid`,
    )
    .all()
    .reduce((columnsByTable, r) => {
      const table = String(r.tbl)

      return columnsByTable.set(table, [...(columnsByTable.get(table) ?? []), String(r.col)])
    }, new Map<string, string[]>())

/** Only ALTER TABLE ... RENAME TO makes one table go and another appear in a single statement. */
const findRename = (
  before: ReadonlyMap<string, readonly string[]>,
  after: ReadonlyMap<string, readonly string[]>,
): RenameStep[] => {
  const [from, ...otherGone] = [...before.keys()].filter((name) => !after.has(name))
  const [to, ...otherNew] = [...after.keys()].filter((name) => !before.has(name))
  const isRename =
    from !== undefined && to !== undefined && otherGone.length === 0 && otherNew.length === 0

  return isRename ? [{ kind: RENAME_KIND.TABLE, from, to }] : []
}

/**
 * Only ALTER TABLE ... RENAME COLUMN puts another name in the place of one column,
 * and changes nothing else, in a single statement.
 */
const findColumnRename = (
  before: ReadonlyMap<string, readonly string[]>,
  after: ReadonlyMap<string, readonly string[]>,
  statement: string,
): RenameStep[] => {
  const isSameTables = before.size === after.size && [...after.keys()].every((t) => before.has(t))
  const [table, ...otherTables] = [...after].flatMap(([name, columns]) =>
    isSameList(before.get(name) ?? [], columns) ? [] : [name],
  )
  if (!isSameTables || table === undefined || otherTables.length > 0) {
    return []
  }

  const old = before.get(table) ?? []
  const now = after.get(table) ?? []
  const [position, ...otherPositions] = now.flatMap((name, i) => (name === old[i] ? [] : [i]))
  const from = position === undefined ? undefined : old[position]
  const to = position === undefined ? undefined : now[position]
  const isRename =
    old.length === now.length &&
    from !== undefined &&
    to !== undefined &&
    otherPositions.length === 0

  // The new name is the last name of ALTER TABLE ... RENAME COLUMN ... TO <name>.
  return isRename
    ? [{ kind: RENAME_KIND.COLUMN, table, from, to, isQuoted: isLastNameQuoted(statement) }]
    : []
}

const isSameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((x, i) => x === b[i])

/**
 * SQLite writes the new name into the views, triggers and CHECK constraints it
 * rewrites quoted when the rename or the old name quoted it, and bare
 * otherwise. So the base gets the name quoted when a rename of the migrations
 * quoted it (isQuoted). A name goes in bare only when it is all identifier
 * characters (SQLITE_PLAIN_NAME), and otherwise quoted with its quotes doubled
 * (quoteName), so no name can end the statement or add another.
 * A rename that SQLite refuses on the base (a view there that no longer
 * resolves, for example) is left out: the column stays a removed and an added one.
 */
const renameColumn = (db: DatabaseSync, rename: ColumnRename) => {
  const to =
    rename.isQuoted || !SQLITE_PLAIN_NAME.test(rename.to) ? quoteName(rename.to) : rename.to

  try {
    db.prepare(
      `ALTER TABLE ${quoteName(rename.table)} RENAME COLUMN ${quoteName(rename.from)} TO ${to}`,
    ).run()
  } catch {
    // The base keeps the old name; see above.
  }
}

const quoteName = (name: string) =>
  `${SQL_CHAR.DOUBLE_QUOTE}${name.replaceAll(SQL_CHAR.DOUBLE_QUOTE, SQL_CHAR.DOUBLE_QUOTE.repeat(2))}${SQL_CHAR.DOUBLE_QUOTE}`

const readSqlite = (db: DatabaseSync) => {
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
    sqlByName: readSqlByName(db),
    tableInfo: db.prepare('SELECT * FROM pragma_table_xinfo(?)'),
    foreignKeyList: db.prepare('SELECT * FROM pragma_foreign_key_list(?)'),
    indexList: db.prepare('SELECT * FROM pragma_index_list(?)'),
    indexInfo: db.prepare('SELECT * FROM pragma_index_info(?) ORDER BY seqno'),
  }) satisfies SqliteQueries

/**
 * Read once, as a lookup by name scans the whole table. Triggers have names of
 * their own and can share the name of a table, so they are left out.
 */
const readSqlByName = (db: DatabaseSync) =>
  new Map(
    db
      .prepare(`SELECT name, sql FROM sqlite_schema WHERE type <> '${SQLITE_SCHEMA_TYPE.TRIGGER}'`)
      .all()
      .map((r) => [String(r.name), r.sql === null ? null : String(r.sql)]),
  )

/** The CREATE statement of an object; null for an index SQLite made for a constraint. */
const findSql = (queries: SqliteQueries, name: string) => queries.sqlByName.get(name) ?? null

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
        signature: `${isUnique ? 'unique' : 'index'} (${toSqlKey(parts.keys)})${parts.where ? ` where ${toSqlKey(parts.where)}` : ''}`,
      }
    })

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
    .split(SQL_QUOTED)
    // split keeps the captured quoted parts at the odd positions.
    .map((part, i) => {
      if (i % 2) {
        return part.startsWith(SQL_CHAR.SINGLE_QUOTE)
          ? part
          : unquoteIdentifiers(part).toLowerCase()
      }

      return part.toLowerCase().replace(PAREN_PADDING, '$1')
    })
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

const resolveForeignKeys = (tables: readonly SqliteTable[]) => {
  const names = createNameRules(DIALECT.SQLITE)

  return tables.map((table) => ({
    ...table,
    foreignKeys: table.foreignKeys.map((fk): ForeignKey => {
      const parent = tables.find((t) => names.isSame(t.name, fk.refTable))

      return {
        name: null,
        columns: fk.columns,
        refTable: parent ? parent.name : fk.refTable,
        refColumns: resolveReferencedColumns(fk, parent, names),
        onDelete: fk.onDelete,
        onUpdate: fk.onUpdate,
      }
    }),
  }))
}

const resolveReferencedColumns = (
  fk: SqliteForeignKey,
  parent: SqliteTable | undefined,
  names: NameRules,
) => {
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

    return parent?.columns.find((c) => names.isSame(c.name, to))?.name ?? to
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
