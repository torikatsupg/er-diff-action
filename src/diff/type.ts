import type { ForeignKey, Index, OtherObject } from '../schema/type.ts'
import type { ValueOf } from '../utils/types.ts'
import type { CARDINALITY, RISK_KIND, STATUS } from './const.ts'

export type Status = ValueOf<typeof STATUS>

type Cardinality = ValueOf<typeof CARDINALITY>

type RiskKind = ValueOf<typeof RISK_KIND>

/** Both ends of the relationship a foreign key expresses. */
export type RelationEnds = {
  /** How many parent rows a child row points to. */
  parent: Cardinality
  /** How many child rows can point to one parent row. */
  child: Cardinality
}

type ColumnChanges = {
  type?: true
  notNull?: true
  default?: true
  keys?: true
}

export type ColumnDiff = {
  status: Status
  /** For "changed": what changed. Empty otherwise. */
  changed: ColumnChanges
}

/** The same constraint on both sides that changed; drawn as one yellow line. */
export type RelationChange = {
  before: ForeignKey
  after: ForeignKey
  /** Each change as "old → new". */
  what: string[]
}

export type TableDiff = {
  name: string
  status: Status
  /** Keyed by nameKey(column name). */
  columns: Map<string, ColumnDiff>
  relations: {
    removed: ForeignKey[]
    added: ForeignKey[]
    changed: RelationChange[]
  }
  indexes: {
    removed: Index[]
    added: Index[]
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
  /** Keyed by nameKey(table name); only tables that changed. */
  tables: Map<string, TableDiff>
  others: OthersDiff
  hasChanges: boolean
}

export type Risk = {
  kind: RiskKind
  table: string | null
  text: string
}

/** Key markers of a table as drawn: PK, FK, UQ, IX, numbered when needed (FK1, UQ2*). */
export type KeyLabels = {
  /** Markers per nameKey(column name). */
  columns: Map<string, string[]>
  foreignKeys: string[]
  indexes: string[]
}

/** A foreign key of the base paired with the one of the head that is the same constraint. */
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
