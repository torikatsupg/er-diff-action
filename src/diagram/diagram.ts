import type { Comparison } from '../diff/type.ts'
import { SHORT_SHA_LENGTH } from '../utils/const.ts'
import { DIAGRAM, MAX_PIXELS, MAX_STEP, MIN_SCALE, MIN_STEP, SCALE_STEP } from './const.ts'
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
  if (isTooLarge(smallest)) {
    return omit(
      `it would be ${smallest.width} × ${smallest.height} pixels at the smallest scale (more than ${MAX_PIXELS}).`,
    )
  }

  // The estimate comes from the size at 1.0, which is rounded up, so it can be a step too
  // large. resvg draws the size measured or a pixel less, so measuring decides the zoom
  // and the PNG is drawn once.
  const fit = MIN_SCALE * Math.sqrt(MAX_PIXELS / (smallest.width * smallest.height))
  let step = Math.max(MIN_STEP, Math.min(MAX_STEP, Math.floor(fit / SCALE_STEP + 1e-9)))
  while (step > MIN_STEP && isTooLarge(renderer.measurePng(svg, step * SCALE_STEP))) {
    step--
  }

  const zoom = step * SCALE_STEP
  const image = renderer.renderPng(svg, zoom)
  if (isTooLarge(image)) {
    return omit(
      `it would be ${image.width} × ${image.height} pixels at zoom ${zoom.toFixed(2)} (more than ${MAX_PIXELS}).`,
    )
  }

  return { kind: DIAGRAM.RENDERED, ...image }
}

const omit = (reason: string) => ({
  kind: DIAGRAM.OMITTED,
  reason,
})

const isTooLarge = ({ width, height }: PngSize) => width * height > MAX_PIXELS
