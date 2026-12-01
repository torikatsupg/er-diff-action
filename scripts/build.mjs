import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const dist = path.join(root, 'dist');

await rm(dist, { recursive: true, force: true });
await mkdir(path.join(dist, 'fonts'), { recursive: true });
await build({
  entryPoints: [path.join(root, 'src/index.js')],
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  outfile: path.join(dist, 'index.js'),
  external: ['node:*'],
  legalComments: 'external',
  // Some CommonJS dependencies call require(); give the ESM bundle one.
  banner: { js: "import { createRequire as __erDiffCreateRequire } from 'node:module'; const require = __erDiffCreateRequire(import.meta.url);" },
  logLevel: 'info',
});
await copyFile(path.join(path.dirname(require.resolve('@resvg/resvg-wasm')), 'index_bg.wasm'), path.join(dist, 'resvg.wasm'));
// PGlite loads its WebAssembly and data files next to the module that imports it.
const pglite = path.dirname(require.resolve('@electric-sql/pglite'));
for (const f of ['pglite.wasm', 'pglite.data', 'initdb.wasm']) {
  await copyFile(path.join(pglite, f), path.join(dist, f));
}
for (const f of ['LiberationSans-Regular.ttf', 'LiberationSans-Bold.ttf', 'OFL.txt']) {
  await copyFile(path.join(root, 'fonts', f), path.join(dist, 'fonts', f));
}
// dist/index.js is an ES module wherever the action is checked out.
await writeFile(path.join(dist, 'package.json'), '{ "type": "module" }\n');
