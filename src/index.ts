import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as core from '@actions/core'
import { run } from './run.ts'

// Bundled into dist/index.js; the WebAssembly and fonts are copied next to it by scripts/build.ts.
const here = path.dirname(fileURLToPath(import.meta.url))

run({
  wasmPath: path.join(here, 'resvg.wasm'),
  fontPaths: [
    path.join(here, 'fonts', 'LiberationSans-Regular.ttf'),
    path.join(here, 'fonts', 'LiberationSans-Bold.ttf'),
  ],
}).catch((err: unknown) => {
  core.setFailed(err instanceof Error ? err.message : String(err))
})
