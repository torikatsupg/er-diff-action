import type { Comparison } from '../diff/type.ts'
import { MAX_PIXELS } from './const.ts'
import { buildDot } from './dot.ts'
import { createRenderer } from './render.ts'
import { selectTables } from './select.ts'
import type { DiagramPlan, PlanOptions, RendererAssets } from './type.ts'

/** Chooses the tables to draw and builds the DOT, or says why the diagram is left out. */
export const planDiagram = (
  { before, after, diff }: Comparison,
  { scope, maxTables, collapse }: PlanOptions,
  title: string,
) => {
  const selected = selectTables(before, after, diff, scope)
  if (selected.size === 0) {
    return { omittedReason: 'no tables changed (only objects the diagram does not draw).' }
  }
  if (selected.size > maxTables) {
    return { omittedReason: `it would have ${selected.size} tables (max-tables: ${maxTables}).` }
  }

  return {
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
  if ('omittedReason' in plan) {
    return plan
  }
  const renderer = await createRenderer(assets)
  const svg = renderer.renderSvg(plan.dot)
  const { width, height } = renderer.measurePng(svg)
  if (width * height > MAX_PIXELS) {
    return { omittedReason: `it would be ${width} × ${height} pixels (more than ${MAX_PIXELS}).` }
  }

  return {
    png: renderer.renderPng(svg),
    width,
    height,
  }
}
