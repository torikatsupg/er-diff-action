// Bundles the action into dist/. Run with `node scripts/build.ts` (Node 22.18+ strips the types).
import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { build } from 'esbuild'

const require = createRequire(import.meta.url)
const root = path.resolve(import.meta.dirname, '..')
const dist = path.join(root, 'dist')

await rm(dist, { recursive: true, force: true })
await mkdir(path.join(dist, 'fonts'), { recursive: true })
await build({
  entryPoints: [path.join(root, 'src/index.ts')],
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  outfile: path.join(dist, 'index.js'),
  external: ['node:*'],
  legalComments: 'external',
  // Some CommonJS dependencies call require(), and libpg-query reads its
  // WebAssembly from __dirname; give the ESM bundle both.
  banner: {
    js: "import { createRequire as __erDiffCreateRequire } from 'node:module'; const require = __erDiffCreateRequire(import.meta.url); const __dirname = import.meta.dirname;",
  },
  logLevel: 'info',
})
await copyFile(
  path.join(path.dirname(require.resolve('@resvg/resvg-wasm')), 'index_bg.wasm'),
  path.join(dist, 'resvg.wasm'),
)
const libpgQuery = path.dirname(require.resolve('libpg-query'))
await copyFile(path.join(libpgQuery, 'libpg-query.wasm'), path.join(dist, 'libpg-query.wasm'))
// The WebAssembly carries no license comment for esbuild to collect into index.js.LEGAL.txt.
await copyFile(path.join(libpgQuery, '..', 'LICENSE'), path.join(dist, 'libpg-query.LICENSE'))
// PGlite loads its WebAssembly and data files next to the module that imports it.
const pglite = path.dirname(require.resolve('@electric-sql/pglite'))
await Promise.all(
  ['pglite.wasm', 'pglite.data', 'initdb.wasm'].map((file) =>
    copyFile(path.join(pglite, file), path.join(dist, file)),
  ),
)
await Promise.all(
  ['LiberationSans-Regular.ttf', 'LiberationSans-Bold.ttf', 'OFL.txt'].map((file) =>
    copyFile(path.join(root, 'fonts', file), path.join(dist, 'fonts', file)),
  ),
)
// dist/index.js is an ES module wherever the action is checked out.
await writeFile(path.join(dist, 'package.json'), '{ "type": "module" }\n')
