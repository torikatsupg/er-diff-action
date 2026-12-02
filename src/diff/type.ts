import type { MigrationError } from '../schema/migrationError.ts'
import type {
  Column,
  ForeignKey,
  Index,
  MigrationFile,
  OtherObject,
  Schema,
  Table,
} from '../schema/type.ts'
import type { ValueOf } from '../utils/types.ts'
import type { CARDINALITY, COMPARISON, RISK_KIND, SIDE, STATUS } from './const.ts'

export type Status = ValueOf<typeof STATUS>

export type Side = ValueOf<typeof SIDE>

type Cardinality = ValueOf<typeof CARDINALITY>

export type RiskKind = ValueOf<typeof RISK_KIND>

/** Both ends of the relationship a foreign key expresses. */
export type RelationEnds = {
  /** How many parent rows a child row points to. */
  parent: Cardinality
  /** How many child rows can point to one parent row. */
  child: Cardinality
}

type ColumnChanges = {
  /** Renamed with ALTER TABLE ... RENAME COLUMN; the base name is before.renamedFrom. */
  name?: true
  type?: true
  notNull?: true
  default?: true
}

export type ColumnDiff = {
  status: Status
  /** Null for an added column. */
  before: Column | null
  /** Null for a removed column. */
  after: Column | null
  /** For "changed": what changed. Empty otherwise. */
  changed: ColumnChanges
}

/** The same constraint on both sides that changed; drawn as one amber line. */
export type RelationChange = {
  before: ForeignKey
  after: ForeignKey
  /** Each change as "old → new". */
  what: string[]
}

/** A removed index and the added one that took its place, with the same kind. */
export type IndexPair = {
  before: Index
  after: Index
}

export type IndexChange = IndexPair & {
  /** Each change as "old → new". */
  what: string[]
}

export type TableDiff = {
  name: string
  status: Status
  /** Null for an added table. */
  before: Table | null
  /** Null for a removed table. */
  after: Table | null
  /** Keyed by NameRules.toKey(column name). */
  columns: Map<string, ColumnDiff>
  relations: {
    removed: ForeignKey[]
    added: ForeignKey[]
    changed: RelationChange[]
    /** A foreign key that left its parent for one that leads back to it (drawn as the new line only). */
    moved: ForeignKeyPair[]
  }
  /**
   * `removed` and `added` hold every index missing on the other side, the ones
   * paired in `changed` included, so the diagram still marks both.
   */
  indexes: {
    removed: Index[]
    added: Index[]
    changed: IndexChange[]
  }
  renamedFrom?: string
  notes: string[]
}

export type OthersDiff = {
  added: OtherObject[]
  removed: OtherObject[]
  changed: OtherObject[]
}

export type SchemaDiff = {
  /** Keyed by NameRules.toKey(table name); only tables that changed. */
  tables: Map<string, TableDiff>
  others: OthersDiff
  hasChanges: boolean
}

/** One risky object; the comment lists the objects of each kind on one line. */
export type Risk = {
  kind: RiskKind
  table: string | null
  /** The object as the comment names it, such as `categories.store_id`. */
  object: string
}

/** A foreign key of the base paired with the one of the head that is the same constraint, or that it moved to. */
export type ForeignKeyPair = {
  before: ForeignKey
  after: ForeignKey
}

/** How one column of the base compares with the head, with the note that tells it. */
export type ColumnResult = {
  key: string
  diff: ColumnDiff
  note: string
  isRemoved: boolean
}

/** The migrations of both sides, in the order they are applied. */
export type MigrationSides = {
  base: readonly MigrationFile[]
  head: readonly MigrationFile[]
}

export type MigrationFailure = {
  kind: typeof COMPARISON.FAILED
  side: Side
  error: MigrationError
}

export type Comparison = {
  kind: typeof COMPARISON.COMPARED
  /** The base schema with the table and column renames of the pull request applied. */
  before: Schema
  after: Schema
  diff: SchemaDiff
  risks: Risk[]
}
