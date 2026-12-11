import { readFile } from 'node:fs/promises'
import { initWasm, Resvg } from '@resvg/resvg-wasm'
import { instance } from '@viz-js/viz'
import {
  FONT_FAMILY,
  GRAPHVIZ_LEVEL,
  GRAPHVIZ_STATUS,
  PX_PER_PT,
  SVG_FONT_SIZE,
  SVG_SIZE,
  TEXT_SHRINK,
} from './const.ts'
import { encodePng } from './png.ts'
import type { PngSize, Renderer, RendererAssets } from './type.ts'

/**
 * Creates a renderer that turns DOT into PNG entirely inside Node:
 * Graphviz (WebAssembly) lays the graph out as SVG, and resvg (WebAssembly)
 * rasterizes it with the bundled fonts only. The SVG never leaves the process.
 */
export const createRenderer = async ({
  wasmPath,
  fontPaths,
}: RendererAssets): Promise<Renderer> => {
  const [viz, wasm, ...fonts] = await Promise.all([
    instance(),
    readFile(wasmPath),
    ...fontPaths.map((path) => readFile(path)),
  ])
  await initResvg(wasm)
  const font = {
    fontBuffers: fonts.map((buffer) => new Uint8Array(buffer)),
    defaultFontFamily: FONT_FAMILY,
    sansSerifFamily: FONT_FAMILY,
    serifFamily: FONT_FAMILY,
    monospaceFamily: FONT_FAMILY,
  }

  return {
    renderSvg: (dot) => {
      const result = viz.render(dot, { format: 'svg', engine: 'dot' })
      const errors = result.errors
        .filter((error) => error.level === GRAPHVIZ_LEVEL.ERROR)
        .map((error) => error.message)
      if (result.status !== GRAPHVIZ_STATUS.SUCCESS || errors.length > 0) {
        throw new Error(`Graphviz failed: ${errors.join(' ') || 'unknown error'}`)
      }

      return shrinkText(result.output)
    },
    measurePng: measureSvg,
    renderPng: (svg, zoom) => {
      const resvg = new Resvg(svg, {
        font,
        fitTo: { mode: 'zoom', value: zoom },
        // encodePng drops the alpha channel, so every pixel must be opaque.
        background: 'white',
      })
      try {
        const image = resvg.render()
        const size = { width: image.width, height: image.height }
        const png = encodePng(image.pixels, size)
        image.free()

        return { png, ...size }
      } finally {
        resvg.free()
      }
    },
  }
}

/**
 * Scales every font-size attribute Graphviz wrote. Graphviz escapes all text,
 * so attribute values cannot come from table or column names.
 */
const shrinkText = (svg: string) =>
  svg.replace(
    SVG_FONT_SIZE,
    (_, size: string) => `font-size="${(Number(size) * TEXT_SHRINK).toFixed(2)}"`,
  )

const measureSvg = (svg: string, zoom: number): PngSize => {
  const match = svg.match(SVG_SIZE)
  if (!match) {
    throw new Error('Graphviz returned an SVG without a size')
  }

  return {
    width: Math.ceil(Number(match[1]) * PX_PER_PT * zoom),
    height: Math.ceil(Number(match[2]) * PX_PER_PT * zoom),
  }
}

/** resvg's WebAssembly can be initialized only once per process. */
let resvgReady: Promise<void> | undefined

const initResvg = (wasm: Uint8Array) => {
  resvgReady ??= initWasm(wasm)

  return resvgReady
}
