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
  /** The PNG size at this zoom, rounded up: resvg may draw one pixel less. */
  measurePng: (svg: string, zoom: number) => PngSize
  /** The PNG with the size resvg actually drew. */
  renderPng: (svg: string, zoom: number) => PngSize & { png: Uint8Array }
}

type KeyKind = ValueOf<typeof KEY_LABEL>

/** One key marker of a column. */
export type KeyMark = {
  kind: KeyKind
  /** As drawn: PK, FK, UQ, UQ*, IX or IX*. */
  label: string
}

/** Key markers of a table: PK, FK, UQ and IX, one mark per key a column takes part in. */
export type KeyLabels = {
  /** Markers per NameRules.toKey(column name). */
  columns: Map<string, KeyMark[]>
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
