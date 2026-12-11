import { createRequire } from 'node:module'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { createRenderer } from './render.ts'
import type { Renderer } from './type.ts'

const DOT = 'digraph { a [label="Hello"]; a -> b }'

/** The signature every PNG file starts with. */
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

const WIDTH_OFFSET = 16
const HEIGHT_OFFSET = 20

let renderer: Renderer

beforeAll(async () => {
  renderer = await createRenderer({
    wasmPath: path.join(
      path.dirname(createRequire(import.meta.url).resolve('@resvg/resvg-wasm')),
      'index_bg.wasm',
    ),
    fontPaths: [
      path.resolve(import.meta.dirname, '../../fonts/LiberationSans-Regular.ttf'),
      path.resolve(import.meta.dirname, '../../fonts/LiberationSans-Bold.ttf'),
    ],
  })
})

describe('createRenderer', () => {
  it('renders a PNG whose size is the one measured beforehand', () => {
    const svg = renderer.renderSvg(DOT)
    const { width, height } = renderer.measurePng(svg, 1.5)
    const image = renderer.renderPng(svg, 1.5)
    const png = Buffer.from(image.png)

    expect([...png.subarray(0, PNG_SIGNATURE.length)]).toEqual(PNG_SIGNATURE)
    expect(width).toBeGreaterThan(0)
    // The measure rounds up and resvg rounds to the nearest pixel.
    expect(Math.abs(png.readUInt32BE(WIDTH_OFFSET) - width)).toBeLessThanOrEqual(1)
    expect(Math.abs(png.readUInt32BE(HEIGHT_OFFSET) - height)).toBeLessThanOrEqual(1)
    expect(png.readUInt32BE(WIDTH_OFFSET)).toBe(image.width)
    expect(png.readUInt32BE(HEIGHT_OFFSET)).toBe(image.height)
  })

  it('draws a smaller PNG at a lower zoom', () => {
    const svg = renderer.renderSvg(DOT)

    expect(renderer.renderPng(svg, 1).width).toBeLessThan(renderer.renderPng(svg, 1.5).width)
  })

  it('draws text smaller than Graphviz laid it out, so it never gets cut at a cell edge', () => {
    // fontsize=10 for layout; the SVG says 10 * 0.92.
    const svg = renderer.renderSvg('digraph { node [fontsize=10]; a }')

    expect(svg).toContain('font-size="9.20"')
    expect(svg).not.toContain('font-size="10.00"')
  })

  it('fails loudly on DOT that Graphviz rejects', () => {
    expect(() => renderer.renderSvg('digraph { a [label=<<TABLE><TR></TR></TABLE>>] }')).toThrow(
      /Graphviz failed/,
    )
  })

  it('refuses an SVG without a size', () => {
    expect(() => renderer.measurePng('<svg></svg>', 1)).toThrow('without a size')
  })
})
