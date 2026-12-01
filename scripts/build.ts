// Bundles the action into dist/. Run with `node scripts/build.ts` (Node 22.18+ strips the types).
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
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

// The WebAssembly and font files carry no license comment for esbuild to collect into
// index.js.LEGAL.txt, so their notices go into one file. Texts the npm packages lack
// are stored in licenses/ (see licenses/README.md).
const notices = [
  {
    covers: 'pglite.wasm, pglite.data, initdb.wasm',
    from: '@electric-sql/pglite (Apache-2.0)',
    license: path.join(pglite, '..', 'LICENSE'),
  },
  {
    covers: 'pglite.wasm, pglite.data, initdb.wasm (PostgreSQL 18)',
    from: 'PostgreSQL (PostgreSQL License)',
    license: path.join(root, 'licenses/PostgreSQL-COPYRIGHT.txt'),
  },
  {
    covers: 'libpg-query.wasm',
    from: 'libpg-query (MIT)',
    license: path.join(libpgQuery, '..', 'LICENSE'),
  },
  {
    covers: 'libpg-query.wasm',
    from: 'libpg_query / pg_query (BSD-3-Clause)',
    license: path.join(root, 'licenses/pg_query-BSD-3-Clause.txt'),
  },
  {
    covers: 'libpg-query.wasm (PostgreSQL code)',
    from: 'PostgreSQL (PostgreSQL License)',
    license: path.join(root, 'licenses/PostgreSQL-COPYRIGHT.txt'),
  },
  {
    covers: 'resvg.wasm',
    from: '@resvg/resvg-wasm (MPL-2.0)',
    license: path.join(root, 'licenses/resvg-MPL-2.0.txt'),
  },
  {
    covers: 'fonts/LiberationSans-Regular.ttf, fonts/LiberationSans-Bold.ttf',
    from: 'Liberation Sans (SIL Open Font License 1.1)',
    license: path.join(root, 'fonts/OFL.txt'),
  },
]
const sections = await Promise.all(
  notices.map(
    async (notice) =>
      `${notice.from}\nUsed by: ${notice.covers}\n\n${(await readFile(notice.license, 'utf8')).trim()}\n`,
  ),
)
await writeFile(
  path.join(dist, 'THIRD_PARTY_NOTICES.txt'),
  `${sections.join(`\n${'='.repeat(78)}\n\n`)}`,
)
// dist/index.js is an ES module wherever the action is checked out.
await writeFile(path.join(dist, 'package.json'), '{ "type": "module" }\n')
