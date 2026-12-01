import { test, before as setup } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { diffSchemas } from '../src/diff.js';
import { buildDot, COLORS, escapeDotString, escapeHtml, mergeColumns, MUTED } from '../src/dot.js';
import { createRenderer, shrinkText } from '../src/render.js';
import { schema } from './helpers.js';

const require = createRequire(import.meta.url);
const root = path.resolve(import.meta.dirname, '..');
let renderer;
let BEFORE;
let AFTER;
let DIFF;
let DOT;
const ALL = new Set(['authors', 'books', 'gone', 'fresh', 'publishers', 'imprints', 'wide']);

setup(async () => {
  renderer = await createRenderer({
    wasmPath: path.join(path.dirname(require.resolve('@resvg/resvg-wasm')), 'index_bg.wasm'),
    fontPaths: [path.join(root, 'fonts/LiberationSans-Regular.ttf'), path.join(root, 'fonts/LiberationSans-Bold.ttf')],
  });
  const wide = (extra) => `CREATE TABLE wide (id INTEGER PRIMARY KEY, ${Array.from({ length: 12 }, (_, i) => `c${i} TEXT`).join(', ')}${extra});`;
  BEFORE = await schema(`
    CREATE TABLE authors (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE publishers (id INTEGER PRIMARY KEY);
    CREATE TABLE books (id INTEGER PRIMARY KEY, price INTEGER, old_col TEXT, title TEXT,
      author_id INTEGER NOT NULL REFERENCES authors, pub_id INT REFERENCES publishers);
    CREATE INDEX books_title ON books (title);
    CREATE TABLE gone (id INTEGER PRIMARY KEY, book_id INT REFERENCES books);
    ${wide('')}`);
  AFTER = await schema(`
    CREATE TABLE authors (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE publishers (id INTEGER PRIMARY KEY);
    CREATE TABLE imprints (id INTEGER PRIMARY KEY);
    CREATE TABLE books (id INTEGER PRIMARY KEY, price TEXT NOT NULL DEFAULT 0, title TEXT, new_col TEXT,
      author_id INTEGER NOT NULL REFERENCES authors ON DELETE CASCADE, pub_id INT REFERENCES imprints);
    CREATE TABLE fresh (id INTEGER PRIMARY KEY, book_id INT NOT NULL UNIQUE REFERENCES books);
    ${wide(', c99 INT')}`);
  DIFF = diffSchemas(BEFORE, AFTER);
  DOT = buildDot({ before: BEFORE, after: AFTER, diff: DIFF, selected: ALL, title: 'PR #1' });
});

/** The HTML of one table node, split into rows. */
function rows(dot, table) {
  const line = dot.split('\n').find((l) => new RegExp(`<B>([-+] )?${table}\\s*</B>`).test(l));
  return line.split('<TR>').slice(1);
}
const row = (dot, table, column) => rows(dot, table).find((r) => r.includes(`>${column}<`) || r.includes(`>${column} <`));
const nodeId = (dot, table) => dot.split('\n').find((l) => new RegExp(`<B>([-+] )?${table}\\s*</B>`).test(l)).trim().split(' ')[0];
const edges = (dot) => dot.split('\n').filter((l) => l.includes(' -> '));

test('merges both versions of a table, keeping removed columns in place', () => {
  const merged = mergeColumns(BEFORE.tables.get('books'), AFTER.tables.get('books'), DIFF.tables.get('books'));
  assert.deepEqual(
    merged.map((r) => `${r.name}:${r.diff?.status ?? ''}`),
    ['id:', 'price:changed', 'old_col:removed', 'title:', 'new_col:added', 'author_id:', 'pub_id:'],
  );
});

test('removed in red, added in green, table headers in the same colour', () => {
  assert.match(DOT, new RegExp(`BGCOLOR="${COLORS.removed.fill}" ALIGN="CENTER"><FONT COLOR="[^"]+"><B>- gone</B>`));
  assert.match(DOT, new RegExp(`BGCOLOR="${COLORS.added.fill}" ALIGN="CENTER"><FONT COLOR="[^"]+"><B>\\+ fresh</B>`));
  assert.ok(row(DOT, 'books', 'old_col').includes(COLORS.removed.fill));
  assert.ok(row(DOT, 'books', 'new_col').includes(COLORS.added.fill));
});

test('changed columns are yellow and show old → new; "?" marks NULL', () => {
  const r = row(DOT, 'books', 'price');
  assert.ok(r.includes(COLORS.changed.fill));
  assert.ok(r.includes('INTEGER? → TEXT'), 'type and NULL');
  assert.ok(r.includes('DEFAULT — → 0'));
  assert.ok(row(DOT, 'books', 'title').includes('TEXT?'));
  assert.ok(row(DOT, 'books', 'author_id').includes('>INTEGER<'), 'NOT NULL has no mark');
});

test('key markers: PK, FK, UQ, IX', () => {
  assert.ok(row(DOT, 'fresh', 'book_id').includes('FK UQ'));
  assert.ok(row(DOT, 'books', 'author_id').includes('>FK1<'), 'two foreign keys are numbered');
  assert.ok(row(DOT, 'books', 'id').includes('>PK<'));
});

test('unchanged tables and rows are muted', () => {
  assert.ok(!row(DOT, 'books', 'title').includes('BGCOLOR'));
  assert.ok(!row(DOT, 'books', 'title').includes('FONT COLOR'), 'muted text uses the node default colour');
  assert.match(DOT, new RegExp(`fontcolor="${MUTED.text}"`));
  assert.match(DOT, new RegExp(`BGCOLOR="${MUTED.header}" ALIGN="CENTER"><B>authors</B>`));
});

test('footer rows: removed index, referential actions', () => {
  const books = rows(DOT, 'books').join('');
  assert.ok(books.includes('- IX (title)'));
  assert.ok(books.includes('~ FK1 → authors: ON DELETE NO ACTION → CASCADE'));
  assert.match(books, new RegExp(`BGCOLOR="${COLORS.changed.fill}" ALIGN="LEFT"><FONT COLOR="[^"]+"><FONT POINT-SIZE="9">~ FK1`));
  assert.ok(books.includes('- FK2 → publishers'), 'the old target');
  assert.ok(books.includes('+ FK2 → imprints'), 'the new target');
});

test('large tables collapse unchanged non-key columns', () => {
  const wide = rows(DOT, 'wide');
  assert.ok(wide.some((r) => r.includes('+12 unchanged columns')));
  assert.ok(wide.some((r) => r.includes('>c99<')));
  assert.ok(wide.some((r) => r.includes('>id<')), 'keys stay');
  const all = buildDot({ before: BEFORE, after: AFTER, diff: DIFF, selected: ALL, title: 'T', collapse: false });
  assert.ok(!all.includes('unchanged column'));
});

test('lines: another target is drawn twice (old dashed red, new green); the same two tables, one yellow line', () => {
  const books = nodeId(DOT, 'books');
  const [pubs, imprints, authors] = ['publishers', 'imprints', 'authors'].map((t) => nodeId(DOT, t));
  const find = (from, to) => edges(DOT).filter((l) => l.startsWith(`  ${from} -> ${to} `));
  assert.match(find(books, pubs)[0], new RegExp(`arrowtail=crowodot, arrowhead=teeodot, color="${COLORS.removed.line}", penwidth=2.2, style=dashed\\]`));
  assert.match(find(books, imprints)[0], new RegExp(`color="${COLORS.added.line}", penwidth=2.2\\]`));
  assert.equal(find(books, authors).length, 1, 'ON DELETE changed between the same tables: one line');
  assert.match(find(books, authors)[0], new RegExp(`color="${COLORS.changed.line}", penwidth=2.2\\]`));
  assert.ok(!DOT.includes('shape=plain, label=<<TABLE BORDER="0"'), 'no names on lines by default');
  assert.ok(edges(DOT).filter((l) => !l.includes('color=')).every((l) => /^  t\d+ -> t\d+ \[arrowtail=\w+, arrowhead=\w+\];$/.test(l)));
});

test('with lineLabels, changed lines go through a node that names them', () => {
  const dot = buildDot({ before: BEFORE, after: AFTER, diff: DIFF, selected: ALL, title: 'T', lineLabels: true });
  const books = nodeId(dot, 'books');
  const lines = dot.split('\n');
  const named = lines.filter((l) => new RegExp(`^  ${books}_[arc]\\d+ \\[shape=plain`).test(l));
  assert.equal(named.length, 3);
  assert.ok(named.some((l) => /author_id → authors\s*<BR\/>ON DELETE NO ACTION → CASCADE/.test(l)));
  assert.ok(lines.some((l) => new RegExp(`^  ${books} -> ${books}_c\\d+ \\[arrowtail=crowodot, arrowhead=none, color="${COLORS.changed.line}"`).test(l)));
});

test('vertical by default; horizontal on request', () => {
  assert.match(DOT, /rankdir=TB/);
  assert.match(buildDot({ before: BEFORE, after: AFTER, diff: DIFF, selected: ALL, title: 'T', direction: 'horizontal' }), /rankdir=LR/);
});

test('ortho lines connect boxes; curved lines connect rows only when horizontal', () => {
  assert.match(DOT, /splines=ortho/);
  assert.ok(edges(DOT).every((l) => /^  t\d+ -> t\d+ \[/.test(l)), 'no ports');
  const vertical = buildDot({ before: BEFORE, after: AFTER, diff: DIFF, selected: ALL, title: 'T', edgeStyle: 'curved' });
  assert.match(vertical, /splines=spline/);
  assert.ok(edges(vertical).every((l) => /^  t\d+ -> t\d+ \[/.test(l)), 'vertical curves connect boxes');
  const horizontal = buildDot({ before: BEFORE, after: AFTER, diff: DIFF, selected: ALL, title: 'T', edgeStyle: 'curved', direction: 'horizontal' });
  assert.ok(edges(horizontal).every((l) => /^  t\d+:"c\d+e":e -> t\d+:"c\d+w":w \[/.test(l)), 'rows to rows');
});

test('lines go behind boxes; no legend', () => {
  assert.match(DOT, /outputorder=edgesfirst/);
  assert.match(DOT, /nodesep=0.5/);
  assert.ok(!/legend/i.test(DOT));
});

test('crow\'s foot ends follow NOT NULL and uniqueness', () => {
  assert.match(edges(DOT).find((l) => l.startsWith(`  ${nodeId(DOT, 'fresh')} -> `)), /arrowtail=teeodot, arrowhead=teetee/);
});

test('only selected tables and edges between them are drawn', () => {
  const dot = buildDot({ before: BEFORE, after: AFTER, diff: DIFF, selected: new Set(['fresh']), title: 'T' });
  assert.ok(!dot.includes('<B>authors</B>'));
  assert.equal(edges(dot).length, 0);
});

test('escapes names that would break DOT or HTML labels; wide characters get room', async () => {
  assert.equal(escapeHtml('<a href="x">&\'</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
  assert.equal(escapeHtml('a → b'), 'a → b ');
  assert.equal(escapeDotString('a"b\\c\nd'), 'a\\"b\\\\c d');
  const evil = await schema(`CREATE TABLE "x<B>y</B>&amp;"" ]; z" ("<TD>" TEXT DEFAULT '</TD></TR>', id INT);`);
  const dot = buildDot({
    before: await schema(''),
    after: evil,
    diff: diffSchemas(await schema(''), evil),
    selected: new Set([...evil.tables.keys()].map((k) => k.toLowerCase())),
    title: 'T "quoted" \\ title',
  });
  assert.ok(dot.includes('x&lt;B&gt;y&lt;/B&gt;&amp;amp;&quot; ]; z'));
  assert.ok(renderer.dotToSvg(dot).includes('&lt;TD&gt;'));
});

test('renders a PNG and measures it', () => {
  const svg = renderer.dotToSvg(DOT);
  const { width, height } = renderer.measure(svg);
  assert.ok(width > 100 && height > 100);
  const png = Buffer.from(renderer.svgToPng(svg));
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.ok(Math.abs(png.readUInt32BE(16) - width) <= 1, `${png.readUInt32BE(16)} vs ${width}`);
  assert.ok(Math.abs(png.readUInt32BE(20) - height) <= 1);
});

test('text is drawn smaller than Graphviz laid it out', () => {
  assert.equal(shrinkText('<text font-size="10.00">a</text>'), '<text font-size="9.20">a</text>');
});

test('invalid DOT fails loudly', () => {
  assert.throws(() => renderer.dotToSvg('digraph { a [label=<<TABLE><TR></TR></TABLE>>] }'), /Graphviz failed/);
});
