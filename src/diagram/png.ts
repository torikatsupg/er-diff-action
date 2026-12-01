import { crc32, deflateSync } from 'node:zlib'
import {
  PNG_CHUNK,
  PNG_DEFLATE_LEVEL,
  PNG_FILTER_NONE,
  PNG_HEADER,
  PNG_SIGNATURE,
  RGB_CHANNELS,
  RGBA_CHANNELS,
  UINT32_BYTES,
} from './const.ts'
import type { PngSize } from './type.ts'

/**
 * Encodes resvg's RGBA pixels as an 8-bit RGB PNG. resvg's own encoder keeps the
 * alpha channel and filters rows, which makes a diagram's flat colours slower to
 * compress and larger. The pixels must be opaque: alpha is dropped, and resvg's
 * premultiplied colours equal the plain ones only at full alpha.
 */
export const encodePng = (pixels: Uint8Array, size: PngSize) => {
  const header = Buffer.alloc(PNG_HEADER.LENGTH)
  header.writeUInt32BE(size.width)
  header.writeUInt32BE(size.height, UINT32_BYTES)
  header.set([PNG_HEADER.BIT_DEPTH, PNG_HEADER.COLOR_TYPE_RGB], 2 * UINT32_BYTES)
  const data = deflateSync(toScanlines(pixels, size), { level: PNG_DEFLATE_LEVEL })

  return Buffer.concat([
    PNG_SIGNATURE,
    ...toChunk(PNG_CHUNK.HEADER, header),
    ...toChunk(PNG_CHUNK.DATA, data),
    ...toChunk(PNG_CHUNK.END, new Uint8Array()),
  ])
}

/**
 * Drops alpha and starts each row with its filter type. Each pixel is copied as
 * 4 bytes, so its alpha lands where the next pixel (or the next row's filter
 * type) is written afterwards; the last one needs a spare byte at the end.
 */
const toScanlines = (pixels: Uint8Array, { width, height }: PngSize) => {
  const rowLength = 1 + width * RGB_CHANNELS
  const scanlines = new DataView(new ArrayBuffer(rowLength * height + 1))
  const source = new DataView(pixels.buffer, pixels.byteOffset, pixels.byteLength)
  for (let y = 0; y < height; y += 1) {
    scanlines.setUint8(y * rowLength, PNG_FILTER_NONE)
    for (let x = 0; x < width; x += 1) {
      scanlines.setUint32(
        y * rowLength + 1 + x * RGB_CHANNELS,
        source.getUint32((y * width + x) * RGBA_CHANNELS),
      )
    }
  }

  return new Uint8Array(scanlines.buffer, 0, rowLength * height)
}

/** A chunk is its data's length, its type, the data, and a CRC of the type and data. */
const toChunk = (type: string, data: Uint8Array) => {
  const head = Buffer.alloc(2 * UINT32_BYTES)
  head.writeUInt32BE(data.length)
  head.write(type, UINT32_BYTES, 'latin1')
  const crc = Buffer.alloc(UINT32_BYTES)
  crc.writeUInt32BE(crc32(data, crc32(head.subarray(UINT32_BYTES))))

  return [head, data, crc]
}
