import type { Comparison } from '../diff/type.ts'
import { SHORT_SHA_LENGTH } from '../utils/const.ts'
import {
  DIAGRAM,
  MAX_PIXELS,
  MAX_RENDER_ATTEMPTS,
  MAX_SCALE,
  MIN_SCALE,
  MIN_STEP,
  SCALE_STEP,
} from './const.ts'
import { buildDot } from './dot.ts'
import { createRenderer } from './render.ts'
import { selectTables } from './select.ts'
import type { DiagramPlan, PlanOptions, PngSize, RendererAssets, TitleSource } from './type.ts'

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
  const smallest = renderer.measurePng(svg, MIN_SCALE)
  if (smallest.width * smallest.height > MAX_PIXELS) {
    return omitTooLarge(smallest)
  }

  // resvg works in single precision, so the PNG it draws can differ from the measure by a
  // pixel; the drawn size decides, and the next smaller zoom is tried.
  const first = findLargestStep(smallest)
  for (let attempt = 0; attempt < MAX_RENDER_ATTEMPTS && first - attempt >= MIN_STEP; attempt++) {
    const image = renderer.renderPng(svg, (first - attempt) * SCALE_STEP)
    if (image.width * image.height <= MAX_PIXELS) {
      return { kind: DIAGRAM.RENDERED, ...image }
    }
  }

  return omitTooLarge(smallest)
}

/** In SCALE_STEP units. The epsilon absorbs float error in the division. */
const findLargestStep = ({ width, height }: PngSize) => {
  const fit = MIN_SCALE * Math.sqrt(MAX_PIXELS / (width * height))

  return Math.max(MIN_STEP, Math.floor(Math.min(MAX_SCALE, fit) / SCALE_STEP + 1e-9))
}

const omitTooLarge = ({ width, height }: PngSize) =>
  omit(`it would be ${width} × ${height} pixels at the smallest scale (more than ${MAX_PIXELS}).`)

const omit = (reason: string) => ({
  kind: DIAGRAM.OMITTED,
  reason,
})
