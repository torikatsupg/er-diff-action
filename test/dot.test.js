import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { diffSchemas } from '../src/diff.js';
import { buildDot, COLORS, escapeDotString, escapeHtml } from '../src/dot.js';
import { createRenderer } from '../src/render.js';
import { schema } from './helpers.js';

const require = createRequire(import.meta.url);
const root = path.resolve(import.meta.dirname, '..');
let renderer;
before(async () => {
  renderer = await createRenderer({
    wasmPath: path.join(path.dirname(require.resolve('@resvg/resvg-wasm')), 'index_bg.wasm'),
    fontPaths: [path.join(root, 'fonts/LiberationSans-Regular.ttf'), path.join(root, 'fonts/LiberationSans-Bold.ttf')],
  });
});

const BEFORE = schema(`
  CREATE TABLE authors (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
  CREATE TABLE books (id INTEGER PRIMARY KEY, price INTEGER, author_id INTEGER NOT NULL REFERENCES authors);
  CREATE TABLE gone (id INTEGER PRIMARY KEY, book_id INT REFERENCES books);`);
const AFTER = schema(`
  CREATE TABLE authors (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
  CREATE TABLE books (id INTEGER PRIMARY KEY, price NUMERIC, author_id INTEGER NOT NULL REFERENCES authors);
  CREATE TABLE fresh (id INTEGER PRIMARY KEY, book_id INT NOT NULL UNIQUE REFERENCES books);`);
const DIFF = diffSchemas(BEFORE, AFTER);
const ALL = new Set(['authors', 'books', 'gone', 'fresh']);

function rowOf(dot, table, column) {
  const line = dot.split('\n').find((l) => l.includes(`<B>${table}</B>`) || l.includes(`<B>+ ${table}</B>`) || l.includes(`<B>- ${table}</B>`));
  return line.split('<TR>').find((r) => r.includes(`>${column}<`));
}

test('before: removed tables in red (header too), changed columns in yellow, no green', () => {
  const dot = buildDot({ schema: BEFORE, diff: DIFF, selected: ALL, side: 'before', title: 'Before' });
  assert.match(dot, new RegExp(`BGCOLOR="${COLORS.removed.fill}" ALIGN="CENTER"><B>- gone</B>`));
  assert.ok(rowOf(dot, 'books', 'price').includes(COLORS.changed.fill));
  assert.ok(!rowOf(dot, 'books', 'author_id').includes('BGCOLOR'));
  assert.ok(!dot.includes(COLORS.added.fill));
  assert.ok(!dot.includes('fresh'));
  assert.match(dot, new RegExp(`t2:"c1e":e -> t1:"c0w":w \\[arrowtail=crowodot, arrowhead=teeodot, color="${COLORS.removed.line}"`));
});

test('after: added tables in green, changed in yellow, no red', () => {
  const dot = buildDot({ schema: AFTER, diff: DIFF, selected: ALL, side: 'after', title: 'After' });
  assert.match(dot, new RegExp(`BGCOLOR="${COLORS.added.fill}" ALIGN="CENTER"><B>\\+ fresh</B>`));
  assert.ok(rowOf(dot, 'books', 'price').includes(COLORS.changed.fill));
  assert.ok(!dot.includes(COLORS.removed.fill));
  // fresh.book_id is NOT NULL and unique: one-to-one.
  assert.match(dot, /arrowtail=teeodot, arrowhead=teetee, color="#1a7f37"/);
  // books.author_id is unchanged: default colour.
  assert.match(dot, /t1:"c2e":e -> t0:"c0w":w \[arrowtail=crowodot, arrowhead=teetee\];/);
});

test('has a legend with colours and all four symbols', () => {
  const dot = buildDot({ schema: AFTER, diff: DIFF, selected: ALL, side: 'after', title: 'After' });
  assert.match(dot, /cluster_legend/);
  for (const s of ['teetee', 'teeodot', 'crowtee', 'crowodot']) assert.match(dot, new RegExp(`arrowhead=${s}, minlen`));
  for (const label of ['exactly one', 'zero or one', 'one or more', 'zero or more']) assert.ok(dot.includes(label));
});

test('only selected tables and edges between them are drawn', () => {
  const dot = buildDot({ schema: AFTER, diff: DIFF, selected: new Set(['fresh']), side: 'after', title: 'After', omitted: 2 });
  assert.ok(!dot.includes('<B>authors</B>'));
  assert.ok(!dot.includes('->  t'));
  assert.equal((dot.match(/ -> t\d/g) ?? []).length, 0);
  assert.ok(dot.includes('2 more tables not shown'));
});

test('an empty side is drawn with a placeholder', () => {
  const dot = buildDot({ schema: schema(''), diff: DIFF, selected: ALL, side: 'before', title: 'Before' });
  assert.ok(dot.includes('(no tables)'));
});

test('escapes names that would break DOT or HTML labels', () => {
  assert.equal(escapeHtml('<a href="x">&\'</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
  assert.equal(escapeDotString('a"b\\c\nd'), 'a\\"b\\\\c d');
  const evil = schema(`CREATE TABLE "x<B>y</B>&amp;"" ]; z" ("<TD>" TEXT DEFAULT '</TD></TR>', id INT);`);
  const dot = buildDot({
    schema: evil,
    diff: diffSchemas(schema(''), evil),
    selected: new Set([...evil.tables.keys()].map((k) => k.toLowerCase())),
    side: 'after',
    title: 'T "quoted" \\ title',
  });
  assert.ok(dot.includes('x&lt;B&gt;y&lt;/B&gt;&amp;amp;&quot; ]; z'));
  const svg = renderer.dotToSvg(dot);
  assert.ok(svg.includes('&lt;TD&gt;'));
});

test('renders a PNG', () => {
  const dot = buildDot({ schema: AFTER, diff: DIFF, selected: ALL, side: 'after', title: 'After' });
  const png = renderer.dotToPng(dot);
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
});

test('invalid DOT fails loudly', () => {
  assert.throws(() => renderer.dotToSvg('digraph { a [label=<<TABLE><TR></TR></TABLE>>] }'), /Graphviz failed/);
});
