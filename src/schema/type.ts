import type { ValueOf } from '../utils/types.ts'
import type { ACTION, DIALECT, OTHER_KIND } from './const.ts'

/*
 * The common shape every dialect reads its schema into. The diff, the diagram
 * and the comment only see this shape, so adding a database means adding a
 * reader in src/schema/ and nothing else.
 */
export type Dialect = ValueOf<typeof DIALECT>

export type Action = ValueOf<typeof ACTION>

export type OtherKind = ValueOf<typeof OTHER_KIND>

export type Column = {
  name: string
  /** The declared type as the database reports it, trimmed. */
  type: string
  notNull: boolean
  /** 1-based position in the primary key, 0 when not part of it. */
  pk: number
  default: string | null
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
  /** The key list as written, e.g. "lower(email)" or "a, b DESC". */
  keys: string
  /** The predicate of a partial index. */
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

/** Something the diagram does not draw in v1. */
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

export type MigrationFile = {
  name: string
  sql: string
}

export type Rename = {
  from: string
  to: string
}
