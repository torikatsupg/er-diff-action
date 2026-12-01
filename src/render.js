import { readFile } from 'node:fs/promises';
import { instance } from '@viz-js/viz';
import { initWasm, Resvg } from '@resvg/resvg-wasm';

const MAX_PNG_SIDE = 16000;
const SCALE = 2;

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
  const fontBuffers = fonts.map((f) => new Uint8Array(f));

  /** @param {string} dot */
  function dotToSvg(dot) {
    const result = viz.render(dot, { format: 'svg', engine: 'dot' });
    const errors = result.errors.filter((e) => e.level === 'error').map((e) => e.message);
    if (result.status !== 'success' || errors.length > 0) {
      throw new Error(`Graphviz failed: ${errors.join(' ') || 'unknown error'}`);
    }
    return result.output;
  }

  return {
    dotToSvg,
    /** @param {string} dot */
    dotToPng(dot) {
      return svgToPng(dotToSvg(dot), fontBuffers);
    },
  };
}

let resvgReady;
function initResvg(wasm) {
  resvgReady ??= initWasm(wasm);
  return resvgReady;
}

/**
 * @param {string} svg
 * @param {Uint8Array[]} fontBuffers
 */
function svgToPng(svg, fontBuffers) {
  const font = {
    fontBuffers,
    defaultFontFamily: 'Liberation Sans',
    sansSerifFamily: 'Liberation Sans',
    serifFamily: 'Liberation Sans',
    monospaceFamily: 'Liberation Sans',
  };
  const probe = new Resvg(svg, { font });
  const largest = Math.max(probe.width, probe.height);
  probe.free();
  const zoom = Math.max(0.1, Math.min(SCALE, MAX_PNG_SIDE / largest));
  const resvg = new Resvg(svg, { font, fitTo: { mode: 'zoom', value: zoom }, background: 'white' });
  try {
    const image = resvg.render();
    const png = image.asPng();
    image.free();
    return png;
  } finally {
    resvg.free();
  }
}
