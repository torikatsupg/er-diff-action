import { readFile } from 'node:fs/promises';
import { instance } from '@viz-js/viz';
import { initWasm, Resvg } from '@resvg/resvg-wasm';

/**
 * Zoom applied by resvg. Graphviz sizes the SVG in points and resvg reads a
 * point as 4/3 pixels, so this gives 2 pixels per point.
 */
export const SCALE = 1.5;
const PX_PER_PT = (4 / 3) * SCALE;
/**
 * Graphviz lays text out with its own estimate of the font's widths. Drawing
 * the text this much smaller than the size used for layout leaves a margin,
 * so text never gets cut at the edge of a cell.
 */
export const TEXT_SHRINK = 0.92;

/**
 * Creates a renderer that turns DOT into PNG entirely inside Node:
 * Graphviz (WebAssembly) lays the graph out as SVG, and resvg (WebAssembly)
 * rasterizes it with the bundled fonts only. The SVG never leaves the process.
 *
 * @param {{wasmPath: string, fontPaths: string[]}} assets
 */
export async function createRenderer({ wasmPath, fontPaths }) {
  const [viz, wasm, ...fonts] = await Promise.all([
    instance(),
    readFile(wasmPath),
    ...fontPaths.map((p) => readFile(p)),
  ]);
  await initResvg(wasm);
  const font = {
    fontBuffers: fonts.map((f) => new Uint8Array(f)),
    defaultFontFamily: 'Liberation Sans',
    sansSerifFamily: 'Liberation Sans',
    serifFamily: 'Liberation Sans',
    monospaceFamily: 'Liberation Sans',
  };

  /** @param {string} dot */
  function dotToSvg(dot) {
    const result = viz.render(dot, { format: 'svg', engine: 'dot' });
    const errors = result.errors.filter((e) => e.level === 'error').map((e) => e.message);
    if (result.status !== 'success' || errors.length > 0) {
      throw new Error(`Graphviz failed: ${errors.join(' ') || 'unknown error'}`);
    }
    return shrinkText(result.output);
  }

  /**
   * Size of the PNG the SVG would become.
   * @param {string} svg
   */
  function measure(svg) {
    const m = svg.match(/<svg[^>]*\swidth="([\d.]+)pt"[^>]*\sheight="([\d.]+)pt"/);
    if (!m) throw new Error('Graphviz returned an SVG without a size');
    return { width: Math.ceil(Number(m[1]) * PX_PER_PT), height: Math.ceil(Number(m[2]) * PX_PER_PT) };
  }

  /** @param {string} svg */
  function svgToPng(svg) {
    const resvg = new Resvg(svg, { font, fitTo: { mode: 'zoom', value: SCALE }, background: 'white' });
    try {
      const image = resvg.render();
      const png = image.asPng();
      image.free();
      return png;
    } finally {
      resvg.free();
    }
  }

  return { dotToSvg, measure, svgToPng, dotToPng: (dot) => svgToPng(dotToSvg(dot)) };
}

/**
 * Scales every font-size attribute Graphviz wrote. Graphviz escapes all text,
 * so attribute values cannot come from table or column names.
 * @param {string} svg
 */
export function shrinkText(svg) {
  return svg.replace(/font-size="([\d.]+)"/g, (_, size) => `font-size="${(Number(size) * TEXT_SHRINK).toFixed(2)}"`);
}

let resvgReady;
function initResvg(wasm) {
  resvgReady ??= initWasm(wasm);
  return resvgReady;
}
