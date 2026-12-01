import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffSchemas } from '../src/diff.js';
import { emptySchema } from '../src/model.js';
import { pgSchema, schema } from './helpers.js';

const BASE = `
  CREATE TABLE authors (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
  CREATE TABLE publishers (id INTEGER PRIMARY KEY, name TEXT);
  CREATE TABLE books (id INTEGER PRIMARY KEY, title TEXT NOT NULL, price INTEGER,
    author_id INTEGER NOT NULL REFERENCES authors (id), imprint_id INTEGER REFERENCES publishers (id));
  CREATE TABLE gone (id INTEGER PRIMARY KEY);`;
const rels = (list) => list.map((fk) => `${fk.columns.join(',')}->${fk.refTable}`);

test('identical schemas have no changes', async () => {
  const d = diffSchemas(await schema(BASE), await schema(BASE));
  assert.equal(d.hasChanges, false);
});

test('table and column additions and removals', async () => {
  const d = diffSchemas(
    await schema(BASE),
    await schema(BASE, 'DROP TABLE gone; CREATE TABLE fresh (id INT, x TEXT); ALTER TABLE authors ADD COLUMN born INT; ALTER TABLE books DROP COLUMN price;'),
  );
  assert.equal(d.tables.get('gone').status, 'removed');
  assert.equal(d.tables.get('gone').columns.get('id').status, 'removed');
  assert.equal(d.tables.get('fresh').status, 'added');
  assert.equal(d.tables.get('authors').columns.get('born').status, 'added');
  assert.equal(d.tables.get('books').columns.get('price').status, 'removed');
  assert.equal(d.tables.has('publishers'), false);
});

test('type, NULL, default and key changes mark the column, and say what changed', async () => {
  const before = await schema('CREATE TABLE u (id INTEGER PRIMARY KEY); CREATE TABLE t (id INTEGER PRIMARY KEY, a INTEGER, b TEXT, c INT DEFAULT 1, d TEXT, e INT, f INT);');
  const after = await schema('CREATE TABLE u (id INTEGER PRIMARY KEY); CREATE TABLE t (id INTEGER PRIMARY KEY, a TEXT, b TEXT NOT NULL, c INT DEFAULT 2, d TEXT UNIQUE, e int, f INT REFERENCES u);');
  const t = diffSchemas(before, after).tables.get('t');
  assert.deepEqual(t.columns.get('a'), { status: 'changed', changed: { type: true } });
  assert.deepEqual(t.columns.get('b'), { status: 'changed', changed: { notNull: true } });
  assert.deepEqual(t.columns.get('c'), { status: 'changed', changed: { default: true } });
  assert.deepEqual(t.columns.get('d'), { status: 'changed', changed: { keys: true } });
  assert.deepEqual(t.columns.get('f'), { status: 'changed', changed: { keys: true } }, '— → FK');
  assert.equal(t.columns.has('e'), false, 'type case does not count as a change');
  assert.ok(t.notes.includes('column a: type INTEGER → TEXT'));
  assert.ok(t.notes.includes('column b: NULL → NOT NULL'));
});

test('re-pointing a foreign key: old line removed, new line added; the column is unchanged', async () => {
  const after = await schema(BASE.replace('REFERENCES publishers (id)', 'REFERENCES imprints (id)'), 'CREATE TABLE imprints (id INTEGER PRIMARY KEY);');
  const books = diffSchemas(await schema(BASE), after).tables.get('books');
  assert.deepEqual(rels(books.relations.removed), ['imprint_id->publishers']);
  assert.deepEqual(rels(books.relations.added), ['imprint_id->imprints']);
  assert.equal(books.columns.size, 0);
  assert.ok(books.notes.includes('foreign key (imprint_id): now references imprints'));
});

test('a cardinality change replaces the line', async () => {
  const after = await schema(BASE.replace('imprint_id INTEGER REFERENCES', 'imprint_id INTEGER NOT NULL REFERENCES'));
  const books = diffSchemas(await schema(BASE), after).tables.get('books');
  assert.deepEqual(rels(books.relations.removed), ['imprint_id->publishers']);
  assert.deepEqual(rels(books.relations.added), ['imprint_id->publishers']);
  assert.ok(books.notes.some((n) => n.includes('zero or more to zero or one → zero or more to exactly one')));
});

test('an ON DELETE / ON UPDATE change replaces the line', async () => {
  const after = await schema(BASE.replace('REFERENCES authors (id)', 'REFERENCES authors (id) ON DELETE CASCADE'));
  const books = diffSchemas(await schema(BASE), after).tables.get('books');
  assert.deepEqual(rels(books.relations.removed), ['author_id->authors']);
  assert.deepEqual(rels(books.relations.added), ['author_id->authors']);
  assert.ok(books.notes.includes('foreign key (author_id): ON DELETE NO ACTION → CASCADE'));
});

test('when only the referencing columns change, the line stays and the columns show the change', async () => {
  const before = await schema(`
    CREATE TABLE copies (branch INT, no INT, PRIMARY KEY (branch, no));
    CREATE TABLE loans (id INTEGER PRIMARY KEY, branch INT NOT NULL REFERENCES copies (branch), no INT NOT NULL);`);
  const after = await schema(`
    CREATE TABLE copies (branch INT, no INT, PRIMARY KEY (branch, no));
    CREATE TABLE loans (id INTEGER PRIMARY KEY, branch INT NOT NULL, no INT NOT NULL, FOREIGN KEY (branch, no) REFERENCES copies (branch, no));`);
  const loans = diffSchemas(before, after).tables.get('loans');
  assert.deepEqual(loans.relations, { removed: [], added: [] });
  assert.deepEqual(loans.columns.get('no'), { status: 'changed', changed: { keys: true } });
  assert.deepEqual(loans.columns.get('branch'), { status: 'changed', changed: { keys: true } }, 'FK(branch) → FK(branch,no)');
  assert.ok(loans.notes.includes('foreign key to copies now uses (branch, no) instead of (branch)'));
});

test('unchanged relationships are in neither list', async () => {
  const books = diffSchemas(await schema(BASE), await schema(BASE, 'ALTER TABLE books ADD COLUMN x INT;')).tables.get('books');
  assert.deepEqual(books.relations, { removed: [], added: [] });
});

test('indexes and unique constraints added and removed', async () => {
  const before = await schema('CREATE TABLE t (a INT, b INT, c INT, UNIQUE (a, b)); CREATE INDEX t_c ON t (c);');
  const after = await schema('CREATE TABLE t (a INT, b INT, c INT, UNIQUE (a, c)); CREATE INDEX t_b ON t (b);');
  const t = diffSchemas(before, after).tables.get('t');
  assert.deepEqual(t.indexes.removed.map((i) => i.columns.join(',')), ['a,b', 'c']);
  assert.deepEqual(t.indexes.added.map((i) => i.columns.join(',')), ['a,c', 'b']);
  assert.ok(t.columns.get('b').changed.keys, 'b left the unique key');
  assert.ok(t.columns.get('c').changed.keys, 'c joined the unique key');
  assert.ok(t.columns.get('a').changed.keys, 'a is UQ on both sides, but in another key');
});

test('a removed and an added table with the same columns are marked as possibly renamed', async () => {
  const d = diffSchemas(
    await schema('CREATE TABLE staff (id INTEGER PRIMARY KEY, name TEXT); CREATE TABLE other (id INT);'),
    await schema('CREATE TABLE employees (id INTEGER PRIMARY KEY, name TEXT); CREATE TABLE other (id INT);'),
  );
  assert.equal(d.tables.get('staff').renamedTo, 'employees');
  assert.equal(d.tables.get('employees').renamedFrom, 'staff');
  const different = diffSchemas(await schema('CREATE TABLE staff (id INT, name TEXT);'), await schema('CREATE TABLE employees (id INT, full_name TEXT);'));
  assert.equal(different.tables.get('staff').renamedTo, undefined);
});

test('views, triggers and checks are diffed separately', async () => {
  const d = diffSchemas(
    await schema('CREATE TABLE t (a INT); CREATE VIEW v AS SELECT 1;'),
    await schema('CREATE TABLE t (a INT CHECK (a > 0)); CREATE VIEW v AS SELECT 2; CREATE VIEW w AS SELECT 1;'),
  );
  assert.equal(d.tables.size, 0);
  assert.equal(d.hasChanges, true);
  assert.deepEqual(d.others.added.map((o) => o.name), ['t: CHECK (a > 0)', 'w']);
  assert.deepEqual(d.others.changed.map((o) => o.name), ['v']);
});

test('an empty base marks every table as added (both dialects)', async () => {
  assert.deepEqual([...diffSchemas(emptySchema(), await schema(BASE)).tables.values()].map((t) => t.status), ['added', 'added', 'added', 'added']);
  const pg = await pgSchema(BASE);
  assert.equal(diffSchemas(emptySchema('postgres'), pg).tables.size, 4);
});
