import type { Comparison } from '../diff/type.ts'
import { SHORT_SHA_LENGTH } from '../utils/const.ts'
import { DIAGRAM, MAX_PIXELS } from './const.ts'
import { buildDot } from './dot.ts'
import { createRenderer } from './render.ts'
import { selectTables } from './select.ts'
import type { DiagramPlan, PlanOptions, RendererAssets, TitleSource } from './type.ts'

export const buildDiagramTitle = ({ pullNumber, mergeSha, inputs }: TitleSource, baseSha: string) =>
  `PR #${pullNumber}: base ${baseSha.slice(0, SHORT_SHA_LENGTH)} → merge ${mergeSha.slice(0, SHORT_SHA_LENGTH)} (${inputs.dialect})`

/** Chooses the tables to draw and builds the DOT, or says why the diagram is left out. */
export const planDiagram = (
  { before, after, diff }: Comparison,
  { scope, maxTables, collapse }: PlanOptions,
  title: string,
) => {
  const selected = selectTables(before, after, diff, scope)
  if (selected.size === 0) {
    return omit('no tables changed (only objects the diagram does not draw).')
  }

  if (selected.size > maxTables) {
    return omit(`it would have ${selected.size} tables (max-tables: ${maxTables}).`)
  }

  return {
    kind: DIAGRAM.PLANNED,
    dot: buildDot({
      before,
      after,
      diff,
      selected,
      title,
      collapse,
    }),
  }
}

/** Renders the planned DOT to PNG. A diagram the plan left out stays left out. */
export const renderDiagram = async (plan: DiagramPlan, assets: RendererAssets) => {
  if (plan.kind === DIAGRAM.OMITTED) {
    return plan
  }

  const renderer = await createRenderer(assets)
  const svg = renderer.renderSvg(plan.dot)
  const { width, height } = renderer.measurePng(svg)
  if (width * height > MAX_PIXELS) {
    return omit(`it would be ${width} × ${height} pixels (more than ${MAX_PIXELS}).`)
  }

  return {
    kind: DIAGRAM.RENDERED,
    png: renderer.renderPng(svg),
    width,
    height,
  }
}

const omit = (reason: string) => ({
  kind: DIAGRAM.OMITTED,
  reason,
})
