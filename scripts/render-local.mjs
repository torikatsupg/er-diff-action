// Draws the diff of two local migration directories, for development:
//   npm run render-local -- <dialect> <before-dir> <after-dir> <out-dir> [ortho|curved] [vertical|horizontal] [related|all]
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { loadSchema } from '../src/dialects/index.js';
import { diffSchemas } from '../src/diff.js';
import { buildDot } from '../src/dot.js';
import { orderFiles } from '../src/files.js';
import { emptySchema } from '../src/model.js';
import { createRenderer } from '../src/render.js';
import { findRisks } from '../src/risk.js';
import { selectTables } from '../src/select.js';

const [dialect, beforeDir, afterDir, outDir, edgeStyle = 'ortho', direction = 'vertical', scope = 'related'] = process.argv.slice(2);
const root = path.resolve(import.meta.dirname, '..');
const require = createRequire(import.meta.url);

async function load(dir) {
  if (!existsSync(dir)) return emptySchema(dialect);
  const files = orderFiles((await readdir(dir)).filter((n) => n.endsWith('.sql')).map((n) => ({ path: n })), 'numeric');
  return loadSchema(dialect, await Promise.all(files.map(async (f) => ({ name: f.path, sql: await readFile(path.join(dir, f.path), 'utf8') }))));
}

const before = await load(beforeDir);
const after = await load(afterDir);
const diff = diffSchemas(before, after);
const renderer = await createRenderer({
  wasmPath: path.join(path.dirname(require.resolve('@resvg/resvg-wasm')), 'index_bg.wasm'),
  fontPaths: [path.join(root, 'fonts/LiberationSans-Regular.ttf'), path.join(root, 'fonts/LiberationSans-Bold.ttf')],
});
const dot = buildDot({ before, after, diff, selected: selectTables(before, after, diff, scope), title: `${dialect}: ${path.basename(beforeDir)} → ${path.basename(afterDir)}`, edgeStyle, direction });
await mkdir(outDir, { recursive: true });
await writeFile(path.join(outDir, 'er-diff.dot'), dot);
const svg = renderer.dotToSvg(dot);
console.log('size', renderer.measure(svg));
await writeFile(path.join(outDir, 'er-diff.png'), renderer.svgToPng(svg));
for (const t of diff.tables.values()) console.log(`${t.name} [${t.status}]: ${t.notes.join(' | ')}`);
for (const o of ['added', 'removed', 'changed']) for (const x of diff.others[o]) console.log(`other ${o}: ${x.kind} ${x.name}`);
for (const r of findRisks(before, after, diff)) console.log('RISK', r.text);
