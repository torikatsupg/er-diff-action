import { beforeEach, describe, expect, it, vi } from 'vitest'
import { identity } from '../utils/function.ts'
import { DIAGRAM, MAX_PIXELS, MAX_RENDER_ATTEMPTS, PX_PER_PT } from './const.ts'
import { renderDiagram } from './diagram.ts'
import type { Renderer } from './type.ts'

/** Reads the size of the SVG in points; the fake renderer reads it from the SVG text. */
const readSvgSize = (svg: string) => {
  const [width, height] = svg.split('x').map(Number)

  return { width: width ?? 0, height: height ?? 0 }
}

let renders = 0
/** Pixels of width the fake draws beyond the measure, to stand for resvg drawing a larger PNG. */
let extraWidth = 0

const fakeRenderer = {
  renderSvg: identity<string>,
  measurePng: (svg, zoom) => {
    const { width, height } = readSvgSize(svg)

    return {
      width: Math.ceil(width * PX_PER_PT * zoom),
      height: Math.ceil(height * PX_PER_PT * zoom),
    }
  },
  renderPng: (svg, zoom) => {
    renders++
    const { width, height } = readSvgSize(svg)

    return {
      // The zoom in hundredths stands in for the PNG, so a test can read it back.
      png: new Uint8Array([Math.round(zoom * 100)]),
      width: Math.round(width * PX_PER_PT * zoom) + extraWidth,
      height: Math.round(height * PX_PER_PT * zoom),
    }
  },
} satisfies Renderer

vi.mock('./render.ts', () => ({ createRenderer: async () => fakeRenderer }))

const assets = { wasmPath: '', fontPaths: [] }
const plan = (width: number, height: number) => ({
  kind: DIAGRAM.PLANNED,
  dot: `${width}x${height}`,
})

describe('renderDiagram', () => {
  beforeEach(() => {
    renders = 0
    extraWidth = 0
  })

  it('draws a diagram that fits at 1.5 at 1.5', async () => {
    const result = await renderDiagram(plan(1000, 500), assets)

    expect(result).toMatchObject({
      kind: DIAGRAM.RENDERED,
      width: 2000,
      height: 1000,
    })
    expect(result.kind === DIAGRAM.RENDERED && result.png[0]).toBe(150)
  })

  it('lowers the zoom until the PNG fits, and returns the size of the PNG drawn', async () => {
    // 5000 × 4000 pt is 80M pixels at 1.5 and 35.6M at 1.0.
    const result = await renderDiagram(plan(5000, 4000), assets)

    if (result.kind !== DIAGRAM.RENDERED) {
      throw new Error('expected a PNG')
    }

    const zoom = (result.png[0] ?? 0) / 100
    expect(zoom).toBeGreaterThan(1)
    expect(zoom).toBeLessThan(1.5)
    expect(result.width * result.height).toBeLessThanOrEqual(MAX_PIXELS)
    expect(result.width).toBe(Math.round(5000 * PX_PER_PT * zoom))
    expect(result.height).toBe(Math.round(4000 * PX_PER_PT * zoom))
    // The next zoom up would not fit.
    const larger = fakeRenderer.measurePng(plan(5000, 4000).dot, zoom + 0.01)
    expect(larger.width * larger.height).toBeGreaterThan(MAX_PIXELS)
  })

  it('draws at 1.0 a diagram that fits only there', async () => {
    // 5300 × 4200 pt is 39.6M pixels at 1.0, and 40.3M at the next step up.
    const result = await renderDiagram(plan(5300, 4200), assets)

    expect(result.kind).toBe(DIAGRAM.RENDERED)
    expect(result.kind === DIAGRAM.RENDERED && result.png[0]).toBe(100)
  })

  it('draws at 1.0 a diagram that is exactly MAX_PIXELS there', async () => {
    const result = await renderDiagram(plan(6000, 3750), assets)

    expect(result).toMatchObject({ kind: DIAGRAM.RENDERED, width: 8000, height: 5000 })
    expect(result.kind === DIAGRAM.RENDERED && result.png[0]).toBe(100)
  })

  it('gives up after MAX_RENDER_ATTEMPTS renders, with its size at 1.0', async () => {
    extraWidth = 1000
    const result = await renderDiagram(plan(5000, 4000), assets)

    expect(renders).toBe(MAX_RENDER_ATTEMPTS)
    expect(result).toEqual({
      kind: DIAGRAM.OMITTED,
      reason: `it would be 6667 × 5334 pixels at the smallest scale (more than ${MAX_PIXELS}).`,
    })
  })

  it('leaves out a diagram that does not fit even at 1.0, with its size at 1.0', async () => {
    const result = await renderDiagram(plan(6000, 6000), assets)

    expect(result).toEqual({
      kind: DIAGRAM.OMITTED,
      reason: `it would be 8000 × 8000 pixels at the smallest scale (more than ${MAX_PIXELS}).`,
    })
  })

  it('keeps a diagram the plan left out', async () => {
    const omitted = { kind: DIAGRAM.OMITTED, reason: 'no tables changed.' }

    expect(await renderDiagram(omitted, assets)).toBe(omitted)
  })
})
