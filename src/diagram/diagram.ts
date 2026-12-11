import type { Comparison } from '../diff/type.ts'
import { SHORT_SHA_LENGTH } from '../utils/const.ts'
import { DIAGRAM, MAX_PIXELS, MAX_SCALE, MIN_SCALE, SCALE_STEP } from './const.ts'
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
    return omit(
      `it would be ${smallest.width} × ${smallest.height} pixels at the smallest scale (more than ${MAX_PIXELS}).`,
    )
  }

  // resvg rounds in single precision, so a zoom that fits by measure can draw a pixel more;
  // the size of the PNG drawn decides, and the next smaller zoom is tried.
  for (let step = largestStep(smallest); step >= MIN_STEP; step--) {
    const image = renderer.renderPng(svg, step * SCALE_STEP)
    if (image.width * image.height <= MAX_PIXELS) {
      return { kind: DIAGRAM.RENDERED, ...image }
    }
  }

  return omit(`it would be more than ${MAX_PIXELS} pixels even at the smallest scale.`)
}

const MIN_STEP = Math.round(MIN_SCALE / SCALE_STEP)

/** The largest zoom, in SCALE_STEP units, that fits by measure; the epsilon absorbs float error. */
const largestStep = ({ width, height }: PngSize) => {
  const fit = MIN_SCALE * Math.sqrt(MAX_PIXELS / (width * height))

  return Math.floor(Math.min(MAX_SCALE, fit) / SCALE_STEP + 1e-9)
}

const omit = (reason: string) => ({
  kind: DIAGRAM.OMITTED,
  reason,
})
