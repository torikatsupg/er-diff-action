import type { ColumnDiff, SchemaDiff, Status, TableDiff } from '../diff/type.ts'
import type { Column, Dialect, ForeignKey, Schema, Table } from '../schema/type.ts'
import type { ValueOf } from '../utils/types.ts'
import type { DIAGRAM, KEY_LABEL, SCOPE } from './const.ts'

export type Scope = ValueOf<typeof SCOPE>

export type DotOptions = {
  before: Schema
  after: Schema
  diff: SchemaDiff
  /** NameRules.toKey() of the tables to draw. */
  selected: ReadonlySet<string>
  title: string
  collapse: boolean
}

export type PlanOptions = {
  scope: Scope
  maxTables: number
  collapse: boolean
}

/** What the title of a pull request's diagram names. */
export type TitleSource = {
  pullNumber: number
  mergeSha: string
  inputs: { dialect: Dialect }
}

/** Why the diagram is left out of the comment. */
type Omission = {
  kind: typeof DIAGRAM.OMITTED
  reason: string
}

export type DiagramPlan =
  | {
      kind: typeof DIAGRAM.PLANNED
      dot: string
    }
  | Omission

/** The PNG, or why there is none. */
export type DiagramResult =
  | (PngSize & {
      kind: typeof DIAGRAM.RENDERED
      png: Uint8Array
    })
  | Omission

export type RendererAssets = {
  wasmPath: string
  fontPaths: readonly string[]
}

export type PngSize = {
  width: number
  height: number
}

export type Renderer = {
  /** Throws on Graphviz errors. */
  renderSvg: (dot: string) => string
  measurePng: (svg: string) => PngSize
  renderPng: (svg: string) => Uint8Array
}

export type KeyKind = ValueOf<typeof KEY_LABEL>

/** One key marker of a column. */
export type KeyMark = {
  kind: KeyKind
  /** As drawn: PK, FK2, UQ1*, ... */
  label: string
  /**
   * The key independent of its number, as buildKeySignature names it (`FK(a,b) to stores`),
   * so the same key has the same meaning in both versions of a table.
   */
  meaning: string
}

/** Key markers of a table as drawn: PK, FK, UQ, IX, numbered when needed (FK1, UQ2*). */
export type KeyLabels = {
  /** Markers per NameRules.toKey(column name). */
  columns: Map<string, KeyMark[]>
  foreignKeys: string[]
  indexes: string[]
}

/** A column of a table as drawn: its state before and after, merged into one row. */
export type Row = {
  name: string
  /** The column as it is drawn: after the change, or before for a removed column. */
  current: Column
  diff: ColumnDiff | undefined
  before: Column | null
  after: Column | null
}

/** One table of the diagram with everything its label needs. */
export type TableNode = {
  /** The table after the change, or before for a removed table. */
  table: Table
  before: Table | null
  after: Table | null
  diff: TableDiff | undefined
  rows: Row[]
  /** Indexes of the rows drawn. */
  visible: Set<number>
  labelsBefore: KeyLabels | null
  labelsAfter: KeyLabels | null
  id: string
}

/** A relationship to draw: the foreign key, the version it belongs to, and how it changed. */
export type EdgePlan = {
  child: TableNode
  /** The version the foreign key belongs to. */
  schema: Schema
  table: Table
  fk: ForeignKey
  status: Status | undefined
}
