import type { StatementSync } from 'node:sqlite'
import type { ValueOf } from '../utils/types.ts'
import type { ACTION, DIALECT, OTHER_KIND, RENAME_KIND } from './const.ts'

/*
 * The common shape every dialect reads its schema into. The diff, the diagram
 * and the comment only see this shape, so adding a database means adding a
 * reader in src/schema/ and nothing else.
 */
export type Dialect = ValueOf<typeof DIALECT>

export type Action = ValueOf<typeof ACTION>

type OtherKind = ValueOf<typeof OTHER_KIND>

export type Column = {
  name: string
  type: string
  notNull: boolean
  /** 1-based position in the primary key, 0 when not part of it. */
  pk: number
  default: string | null
  /** The base name, when a migration renamed the column with ALTER TABLE ... RENAME COLUMN. */
  renamedFrom?: string
}

export type ForeignKey = {
  /** Constraint name; null where the database has none (SQLite). */
  name: string | null
  columns: string[]
  refTable: string
  refColumns: string[]
  onDelete: Action
  onUpdate: Action
}

export type Index = {
  name: string
  /** Null for an expression index. */
  columns: string[] | null
  unique: boolean
  partial: boolean
  definition: string
  keys: string
  where: string | null
  /** What the index does, without the index and table names; equal signatures mean the same index. */
  signature: string
}

export type Table = {
  name: string
  columns: Column[]
  foreignKeys: ForeignKey[]
  /** Excluding the primary key's own index. */
  indexes: Index[]
  /** Column sets unique in every row: the primary key and non-partial unique indexes or constraints. */
  uniques: string[][]
  /** The base name, when a migration renamed the table with ALTER TABLE ... RENAME TO. */
  renamedFrom?: string
}

export type RawTable = Omit<Table, 'uniques'>

export type OtherObject = {
  kind: OtherKind
  name: string
  table: string | null
  definition: string
}

export type Schema = {
  dialect: Dialect
  /** In table name order. */
  tables: Map<string, Table>
  others: OtherObject[]
}

/** How the names of one dialect compare and are shown (createNameRules). */
export type NameRules = {
  /** The name as compared: two names are the same when their keys are equal. */
  toKey: (name: string) => string
  isSame: (a: string, b: string) => boolean
  /** Whether two lists hold the same names, in any order. */
  isSameSet: (a: readonly string[], b: readonly string[]) => boolean
  /** The table by its exact name, or else by a name that is the same. */
  findTable: (tables: Map<string, Table>, name: string) => Table | undefined
  /** SQL text as shown: names without the quotes they do not need (unquoteNames). */
  unquote: (sql: string) => string
}

export type MigrationFile = {
  name: string
  sql: string
}

export type Rename = {
  from: string
  to: string
}

/** A renamed column; `table` names the table as it is in the base, before any table rename. */
export type ColumnRename = {
  table: string
  from: string
  to: string
  /** Whether a rename of the chain quoted the new name; only SQLite reads it (loadSqlite). */
  isQuoted: boolean
}

/** Given the schema the migrations built, the column renames to run on its database. */
export type FindRenames = (schema: Schema) => readonly ColumnRename[]

/** The renames a pull request makes, in base names (`from`) and head names (`to`). */
export type Renames = {
  tables: Rename[]
  columns: ColumnRename[]
}

/** One rename statement; `table` of a column rename names the table at that statement. */
export type RenameStep =
  | ({ kind: typeof RENAME_KIND.TABLE } & Rename)
  | ({ kind: typeof RENAME_KIND.COLUMN } & ColumnRename)

/** A column renamed so far: `table` where the chain started, `current` the table's name now. */
type ColumnRenameChain = ColumnRename & {
  current: string
}

export type RenameChains = {
  tables: Rename[]
  columns: ColumnRenameChain[]
}

/** A foreign key as SQLite lists it; `to` is null for each column of an implicit reference. */
export type SqliteForeignKey = {
  columns: string[]
  refTable: string
  to: (string | null)[]
  onDelete: Action
  onUpdate: Action
}

/** A table as SQLite reports it, before foreign keys are resolved against the other tables. */
export type SqliteTable = {
  name: string
  columns: Column[]
  indexes: Index[]
  foreignKeys: SqliteForeignKey[]
}

export type SqliteQueries = {
  sqlByName: ReadonlyMap<string, string | null>
  tableInfo: StatementSync
  foreignKeyList: StatementSync
  indexList: StatementSync
  indexInfo: StatementSync
}

export type SqliteTableEntry = {
  name: string
  type: string
  isWithoutRowid: boolean
}

export type IndexParts = {
  keys: string
  where: string | null
}

export type PgRelationRow = {
  schema: string
  name: string
  type: string
  oid: number
}

export type PgViewRow = {
  schema: string
  name: string
  kind: string
  def: string | null
}

export type PgAttributeRow = {
  oid: number
  num: number
  name: string
  type: string
  notnull: boolean
  generated: string
  def: string | null
}

export type PgConstraintRow = {
  oid: number
  name: string
  type: string
  /** An array, or a "{1,2}" string. */
  key: unknown
  ref: number
  refkey: unknown
  ondelete: string
  onupdate: string
  def: string
}

export type PgReferencedRow = {
  oid: number
  schema: string
  name: string
  num: number
  att: string
}

export type PgIndexRow = {
  oid: number
  name: string
  key: unknown
  /** How many of key are key columns; the rest are INCLUDE columns. */
  keyCount: number
  uniq: boolean
  partial: boolean
  def: string
}

/** A statement PostgreSQL built with format(), its names quoted. */
export type PgStatementRow = {
  sql: string
}

export type PgTriggerRow = {
  oid: number
  name: string
  def: string
}

/** A table by its display name, with its attribute names by attribute number. */
export type PgRelation = {
  name: string
  attnames: Map<number, string>
}

/** Everything read from the catalog, keyed by table oid. */
export type PgCatalog = {
  /** The tables of the user's schemas. */
  relations: Map<number, PgRelation>
  /** The tables plus any table outside them that a foreign key points at. */
  parents: Map<number, PgRelation>
  attributesByOid: Map<number, PgAttributeRow[]>
  constraintsByOid: Map<number, PgConstraintRow[]>
  indexesByOid: Map<number, PgIndexRow[]>
  triggersByOid: Map<number, PgTriggerRow[]>
}
