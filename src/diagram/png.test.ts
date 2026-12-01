import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { initWasm, Resvg } from '@resvg/resvg-wasm'
import { beforeAll, describe, expect, it } from 'vitest'
import { encodePng } from './png.ts'

const WIDTH = 3
const HEIGHT = 2

/**
 * RGBA pixels of a canvas: inside the image, opaque with a different value in every
 * colour channel, so a shifted or dropped byte shows; outside it, transparent.
 */
const drawCanvas = (width: number, height: number) =>
  Uint8Array.from({ length: width * height * 4 }, (_, i) => {
    const x = Math.floor(i / 4) % width
    const y = Math.floor(i / 4 / width)
    if (x >= WIDTH || y >= HEIGHT) {
      return 0
    }

    return i % 4 === 3 ? 255 : (x * 67 + y * 131 + (i % 4) * 29 + 11) % 256
  })

beforeAll(async () => {
  await initWasm(
    await readFile(
      path.join(
        path.dirname(createRequire(import.meta.url).resolve('@resvg/resvg-wasm')),
        'index_bg.wasm',
      ),
    ),
  )
})

/**
 * Decodes with resvg's PNG decoder by drawing the PNG at the size its header gives,
 * on a canvas one pixel wider and taller.
 */
const decodePng = (png: Uint8Array) => {
  const href = `data:image/png;base64,${Buffer.from(png).toString('base64')}`
  const resvg = new Resvg(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH + 1}" height="${HEIGHT + 1}"><image href="${href}"/></svg>`,
  )
  const image = resvg.render()
  const pixels = image.pixels
  image.free()
  resvg.free()

  return pixels
}

describe('encodePng', () => {
  it('writes a PNG that another decoder reads back at its size, pixel for pixel', () => {
    const png = encodePng(drawCanvas(WIDTH, HEIGHT), { width: WIDTH, height: HEIGHT })

    expect(decodePng(png)).toEqual(drawCanvas(WIDTH + 1, HEIGHT + 1))
  })
})
