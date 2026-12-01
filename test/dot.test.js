import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { diffSchemas } from '../src/diff.js';
import { buildDot, COLORS, escapeDotString, escapeHtml, mergeColumns, MUTED } from '../src/dot.js';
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
  CREATE TABLE publishers (id INTEGER PRIMARY KEY);
  CREATE TABLE books (id INTEGER PRIMARY KEY, price INTEGER, old_col TEXT, title TEXT,
    author_id INTEGER NOT NULL REFERENCES authors, pub_id INT REFERENCES publishers);
  CREATE TABLE gone (id INTEGER PRIMARY KEY, book_id INT REFERENCES books);`);
const AFTER = schema(`
  CREATE TABLE authors (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
  CREATE TABLE publishers (id INTEGER PRIMARY KEY);
  CREATE TABLE imprints (id INTEGER PRIMARY KEY);
  CREATE TABLE books (id INTEGER PRIMARY KEY, price NUMERIC NOT NULL DEFAULT 0, title TEXT, new_col TEXT,
    author_id INTEGER NOT NULL REFERENCES authors, pub_id INT REFERENCES imprints);
  CREATE TABLE fresh (id INTEGER PRIMARY KEY, book_id INT NOT NULL UNIQUE REFERENCES books);`);
const DIFF = diffSchemas(BEFORE, AFTER);
const ALL = new Set(['authors', 'books', 'gone', 'fresh', 'publishers', 'imprints']);
const DOT = buildDot({ before: BEFORE, after: AFTER, diff: DIFF, selected: ALL, title: 'PR #1' });

/** The HTML of one table node, split into rows. */
function rows(dot, table) {
  const line = dot.split('\n').find((l) => new RegExp(`<B>([-+] )?${table}</B>`).test(l));
  return line.split('<TR>').slice(1);
}
const row = (dot, table, column) => rows(dot, table).find((r) => r.includes(`>${column}<`));
const nodeId = (dot, table) => dot.split('\n').find((l) => new RegExp(`<B>([-+] )?${table}</B>`).test(l)).trim().split(' ')[0];

test('merges both versions of a table, keeping removed columns in place', () => {
  const b = BEFORE.tables.get('books');
  const a = AFTER.tables.get('books');
  const merged = mergeColumns(b, a, DIFF.tables.get('books'));
  assert.deepEqual(
    merged.map((r) => `${r.name}:${r.status ?? ''}`),
    ['id:', 'price:changed', 'old_col:removed', 'title:', 'new_col:added', 'author_id:', 'pub_id:'],
  );
});

test('one diagram: removed in red, added in green, table headers in the same colour', () => {
  assert.match(DOT, new RegExp(`BGCOLOR="${COLORS.removed.fill}" ALIGN="CENTER"><FONT COLOR="[^"]+"><B>- gone</B>`));
  assert.match(DOT, new RegExp(`BGCOLOR="${COLORS.added.fill}" ALIGN="CENTER"><FONT COLOR="[^"]+"><B>\\+ fresh</B>`));
  assert.ok(row(DOT, 'books', 'old_col').includes(COLORS.removed.fill));
  assert.ok(row(DOT, 'books', 'new_col').includes(COLORS.added.fill));
});

test('changed columns are yellow and show old → new', () => {
  const r = row(DOT, 'books', 'price');
  assert.ok(r.includes(COLORS.changed.fill));
  assert.ok(r.includes('INTEGER → NUMERIC'));
  assert.ok(r.includes('NULL → NOT NULL'));
  assert.ok(r.includes('DEFAULT (none) → 0'));
});

test('unchanged tables and rows are muted', () => {
  assert.ok(!row(DOT, 'books', 'title').includes('BGCOLOR'));
  assert.ok(!row(DOT, 'books', 'title').includes('FONT COLOR'), 'muted text uses the node default colour');
  assert.match(DOT, new RegExp(`fontcolor="${MUTED.text}"`));
  assert.match(DOT, new RegExp(`BGCOLOR="${MUTED.header}" ALIGN="CENTER"><B>authors</B>`));
});

test('relationships: changed ones are drawn twice, old dashed red and new green; none is yellow', () => {
  const books = nodeId(DOT, 'books');
  const pubs = nodeId(DOT, 'publishers');
  const imprints = nodeId(DOT, 'imprints');
  const authors = nodeId(DOT, 'authors');
  assert.match(DOT, new RegExp(`${books}:"c6e":e -> ${pubs}:"c0w":w \\[[^\\]]*color="${COLORS.removed.line}", style=dashed`));
  assert.match(DOT, new RegExp(`${books}:"c6e":e -> ${imprints}:"c0w":w \\[[^\\]]*color="${COLORS.added.line}"`));
  assert.match(DOT, new RegExp(`${books}:"c5e":e -> ${authors}:"c0w":w \\[arrowtail=crowodot, arrowhead=teetee\\];`), 'unchanged: default muted colour');
  assert.ok(!DOT.includes(COLORS.changed.line));
  // The removed table's relationship is old (red dashed); the added one's is new (green), one-to-one.
  assert.match(DOT, new RegExp(`${nodeId(DOT, 'gone')}:"c1e":e -> ${books}:"c0w":w \\[arrowtail=crowodot, arrowhead=teeodot, color="${COLORS.removed.line}", style=dashed`));
  assert.match(DOT, new RegExp(`${nodeId(DOT, 'fresh')}:"c1e":e -> ${books}:"c0w":w \\[arrowtail=teeodot, arrowhead=teetee, color="${COLORS.added.line}"`));
});

test('has no legend', () => {
  assert.ok(!DOT.includes('legend'));
});

test('only selected tables and edges between them are drawn', () => {
  const dot = buildDot({ before: BEFORE, after: AFTER, diff: DIFF, selected: new Set(['fresh']), title: 'T', omitted: 2 });
  assert.ok(!dot.includes('<B>authors</B>'));
  assert.equal((dot.match(/ -> t\d/g) ?? []).length, 0);
  assert.ok(dot.includes('2 more tables not shown'));
});

test('an empty diagram is drawn with a placeholder', () => {
  const dot = buildDot({ before: schema(''), after: schema(''), diff: DIFF, selected: new Set(), title: 'T' });
  assert.ok(dot.includes('(no tables)'));
});

test('escapes names that would break DOT or HTML labels', () => {
  assert.equal(escapeHtml('<a href="x">&\'</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
  assert.equal(escapeDotString('a"b\\c\nd'), 'a\\"b\\\\c d');
  const evil = schema(`CREATE TABLE "x<B>y</B>&amp;"" ]; z" ("<TD>" TEXT DEFAULT '</TD></TR>', id INT);`);
  const dot = buildDot({
    before: schema(''),
    after: evil,
    diff: diffSchemas(schema(''), evil),
    selected: new Set([...evil.tables.keys()].map((k) => k.toLowerCase())),
    title: 'T "quoted" \\ title',
  });
  assert.ok(dot.includes('x&lt;B&gt;y&lt;/B&gt;&amp;amp;&quot; ]; z'));
  const svg = renderer.dotToSvg(dot);
  assert.ok(svg.includes('&lt;TD&gt;'));
});

test('renders a PNG', () => {
  const png = renderer.dotToPng(DOT);
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
});

test('invalid DOT fails loudly', () => {
  assert.throws(() => renderer.dotToSvg('digraph { a [label=<<TABLE><TR></TR></TABLE>>] }'), /Graphviz failed/);
});
