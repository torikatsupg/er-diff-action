import type { ColumnDiff, KeyLabels, SchemaDiff, Status, TableDiff } from '../diff/type.ts'
import type { Column, ForeignKey, Schema, Table } from '../schema/type.ts'
import type { ValueOf } from '../utils/types.ts'
import type { DIRECTION, EDGE_STYLE, PORT_SIDE, SCOPE } from './const.ts'

export type Scope = ValueOf<typeof SCOPE>

export type EdgeStyle = ValueOf<typeof EDGE_STYLE>

export type Direction = ValueOf<typeof DIRECTION>

export type PortSide = ValueOf<typeof PORT_SIDE>

export type DotOptions = {
  before: Schema
  after: Schema
  diff: SchemaDiff
  /** nameKey() of the tables to draw. */
  selected: ReadonlySet<string>
  title: string
  edgeStyle: EdgeStyle
  direction: Direction
  /** Hide unchanged non-key columns of large tables. */
  collapse: boolean
  /** Name changed lines on the line itself (kept for experiments; off in the action). */
  lineLabels?: boolean
}

export type RendererAssets = {
  wasmPath: string
  fontPaths: readonly string[]
}

export type PngSize = {
  width: number
  height: number
}

export type Renderer = {
  /** DOT to SVG with Graphviz; throws on Graphviz errors. The SVG never leaves the process. */
  renderSvg: (dot: string) => string
  /** Size of the PNG renderPng would produce. */
  measurePng: (svg: string) => PngSize
  renderPng: (svg: string) => Uint8Array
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
  before: Table | undefined
  after: Table | undefined
  diff: TableDiff | undefined
  rows: Row[]
  /** Indexes of the rows drawn. */
  visible: Set<number>
  labelsBefore: KeyLabels | null
  labelsAfter: KeyLabels | null
  id: string
  /** Counter for the name nodes of this table's changed relationships. */
  lineLabelCount: number
}

/** A relationship to draw: the foreign key, the version it belongs to, and how it changed. */
export type EdgePlan = {
  child: TableNode
  /** The version the foreign key belongs to. */
  schema: Schema
  table: Table
  fk: ForeignKey
  status: Status | undefined
  /** For "changed": what changed, as "old → new". */
  what: readonly string[]
}

export type EdgeOptions = {
  isOrtho: boolean
  isVertical: boolean
  hasLineLabels: boolean
}
