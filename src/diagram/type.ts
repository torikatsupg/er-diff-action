import type { SchemaDiff } from '../diff/type.ts'
import type { Schema } from '../schema/type.ts'
import type { ValueOf } from '../utils/types.ts'
import type { DIRECTION, EDGE_STYLE, SCOPE } from './const.ts'

export type Scope = ValueOf<typeof SCOPE>

export type EdgeStyle = ValueOf<typeof EDGE_STYLE>

export type Direction = ValueOf<typeof DIRECTION>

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
