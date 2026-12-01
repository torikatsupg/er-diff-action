// Renders before/after diagrams from two local migration directories, for development:
//   npm run render-local -- <before-dir> <after-dir> <out-dir> [all]
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { emptySchema, loadSchema } from '../src/schema.js';
import { diffSchemas } from '../src/diff.js';
import { selectTables } from '../src/select.js';
import { buildDot } from '../src/dot.js';
import { createRenderer } from '../src/render.js';

const [beforeDir, afterDir, outDir, scope = 'related'] = process.argv.slice(2);
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const require = createRequire(import.meta.url);

async function load(dir) {
  if (!existsSync(dir)) return emptySchema();
  const names = (await readdir(dir)).filter((n) => n.endsWith('.sql')).sort();
  return loadSchema(await Promise.all(names.map(async (name) => ({ name, sql: await readFile(path.join(dir, name), 'utf8') }))));
}

const before = await load(beforeDir);
const after = await load(afterDir);
const diff = diffSchemas(before, after);
const sel = selectTables(before, after, diff, { scope, maxTables: 50 });
const renderer = await createRenderer({
  wasmPath: path.join(path.dirname(require.resolve('@resvg/resvg-wasm')), 'index_bg.wasm'),
  fontPaths: [path.join(root, 'fonts/LiberationSans-Regular.ttf'), path.join(root, 'fonts/LiberationSans-Bold.ttf')],
});
await mkdir(outDir, { recursive: true });
for (const [side, schema] of [['before', before], ['after', after]]) {
  const dot = buildDot({ schema, diff, selected: sel.tables, side, title: side, omitted: sel.omitted });
  await writeFile(path.join(outDir, `${side}.dot`), dot);
  await writeFile(path.join(outDir, `${side}.png`), renderer.dotToPng(dot));
}
for (const t of diff.tables.values()) console.log(t.name, t.status, t.notes.join(' | '));
