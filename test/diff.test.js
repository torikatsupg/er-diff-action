import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyRenames, diffSchemas } from '../src/diff.js';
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
  const before = await schema('CREATE TABLE u (id INTEGER PRIMARY KEY); CREATE TABLE t (id INTEGER PRIMARY KEY, a INTEGER, b TEXT, c INT DEFAULT 1, d TEXT, e VARCHAR(10), g INT, f INT);');
  const after = await schema('CREATE TABLE u (id INTEGER PRIMARY KEY); CREATE TABLE t (id INTEGER PRIMARY KEY, a TEXT, b TEXT NOT NULL, c INT DEFAULT 2, d TEXT UNIQUE, e varchar(10), g int, f INT REFERENCES u);');
  const t = diffSchemas(before, after).tables.get('t');
  assert.deepEqual(t.columns.get('a'), { status: 'changed', changed: { type: true } });
  assert.deepEqual(t.columns.get('b'), { status: 'changed', changed: { notNull: true } });
  assert.deepEqual(t.columns.get('c'), { status: 'changed', changed: { default: true } });
  assert.deepEqual(t.columns.get('d'), { status: 'changed', changed: { keys: true } });
  assert.deepEqual(t.columns.get('f'), { status: 'changed', changed: { keys: true } }, '— → FK');
  assert.deepEqual(t.columns.get('e'), { status: 'changed', changed: { type: true } }, 'the declared type is compared as SQLite reports it');
  assert.equal(t.columns.has('g'), false, 'SQLite itself reports both INT and int as INT');
  assert.ok(t.notes.includes('column a: type INTEGER → TEXT'));
  assert.ok(t.notes.includes('column b: NULL → NOT NULL'));
});

test('re-pointing a foreign key: old line removed, new line added; the column is unchanged', async () => {
  const after = await schema(BASE.replace('REFERENCES publishers (id)', 'REFERENCES imprints (id)'), 'CREATE TABLE imprints (id INTEGER PRIMARY KEY);');
  const books = diffSchemas(await schema(BASE), after).tables.get('books');
  assert.deepEqual(rels(books.relations.removed), ['imprint_id->publishers']);
  assert.deepEqual(rels(books.relations.added), ['imprint_id->imprints']);
  assert.equal(books.columns.size, 0);
  assert.deepEqual(books.relations.changed, []);
  assert.ok(books.notes.includes('foreign key (imprint_id): now references imprints'));
});

const changes = (td) => td.relations.changed.map((c) => `${c.after.columns.join(',')}->${c.after.refTable}: ${c.what.join('; ')}`);

test('a cardinality change between the same tables is one changed relationship', async () => {
  const after = await schema(BASE.replace('imprint_id INTEGER REFERENCES', 'imprint_id INTEGER NOT NULL REFERENCES'));
  const books = diffSchemas(await schema(BASE), after).tables.get('books');
  assert.deepEqual(books.relations.removed, []);
  assert.deepEqual(books.relations.added, []);
  assert.deepEqual(changes(books), ['imprint_id->publishers: to publishers 0..1 → 1']);
});

test('an ON DELETE / ON UPDATE change is one changed relationship', async () => {
  const after = await schema(BASE.replace('REFERENCES authors (id)', 'REFERENCES authors (id) ON DELETE CASCADE ON UPDATE RESTRICT'));
  const books = diffSchemas(await schema(BASE), after).tables.get('books');
  assert.deepEqual(changes(books), ['author_id->authors: ON DELETE NO ACTION → CASCADE; ON UPDATE NO ACTION → RESTRICT']);
  assert.ok(books.notes.includes('foreign key (author_id) → authors: ON DELETE NO ACTION → CASCADE; ON UPDATE NO ACTION → RESTRICT'));
});

test('a change of the referenced columns is one changed relationship', async () => {
  const sql = (ref) => `CREATE TABLE a (id INTEGER PRIMARY KEY, code TEXT UNIQUE); CREATE TABLE b (id INTEGER PRIMARY KEY, a_ref INT REFERENCES a (${ref}));`;
  const b = diffSchemas(await schema(sql('id')), await schema(sql('code'))).tables.get('b');
  assert.deepEqual(changes(b), ['a_ref->a: a(id) → a(code)']);
  assert.equal(b.columns.size, 0);
});

test('an unnamed foreign key on other columns is another constraint (SQLite)', async () => {
  const before = await schema(`
    CREATE TABLE copies (branch INT, no INT, PRIMARY KEY (branch, no));
    CREATE TABLE loans (id INTEGER PRIMARY KEY, branch INT NOT NULL REFERENCES copies (branch), no INT NOT NULL);`);
  const after = await schema(`
    CREATE TABLE copies (branch INT, no INT, PRIMARY KEY (branch, no));
    CREATE TABLE loans (id INTEGER PRIMARY KEY, branch INT NOT NULL, no INT NOT NULL, FOREIGN KEY (branch, no) REFERENCES copies (branch, no));`);
  const loans = diffSchemas(before, after).tables.get('loans');
  assert.deepEqual(rels(loans.relations.removed), ['branch->copies']);
  assert.deepEqual(rels(loans.relations.added), ['branch,no->copies']);
  assert.deepEqual(loans.relations.changed, []);
  assert.deepEqual(loans.columns.get('no'), { status: 'changed', changed: { keys: true } });
});

test('a named constraint keeps its identity by name (PostgreSQL)', async () => {
  const base = `CREATE TABLE copies (branch int, no int, PRIMARY KEY (branch, no));`;
  const before = await pgSchema(`${base} CREATE TABLE loans (id int PRIMARY KEY, branch int NOT NULL, no int NOT NULL,
    CONSTRAINT loans_copy_fkey FOREIGN KEY (branch, no) REFERENCES copies);`);
  const same = await pgSchema(`${base} CREATE TABLE loans (id int PRIMARY KEY, branch int NOT NULL, no int NOT NULL,
    CONSTRAINT loans_copy_fkey FOREIGN KEY (branch, no) REFERENCES copies ON DELETE CASCADE);`);
  assert.deepEqual(changes(diffSchemas(before, same).tables.get('loans')), ['branch,no->copies: ON DELETE NO ACTION → CASCADE']);
  const renamed = await pgSchema(`${base} CREATE TABLE loans (id int PRIMARY KEY, branch int NOT NULL, no int NOT NULL,
    CONSTRAINT loans_copy_fk FOREIGN KEY (branch, no) REFERENCES copies ON DELETE CASCADE);`);
  const r = diffSchemas(before, renamed).tables.get('loans');
  assert.deepEqual(r.relations.changed, [], 'another name is another constraint');
  assert.deepEqual(rels(r.relations.removed), ['branch,no->copies']);
  assert.deepEqual(rels(r.relations.added), ['branch,no->copies']);
});

test('two foreign keys to the same table pair up by columns', async () => {
  const sql = (x) => `CREATE TABLE u (id INTEGER PRIMARY KEY); CREATE TABLE p (id INTEGER PRIMARY KEY, created_by INT REFERENCES u, updated_by INT REFERENCES u ${x});`;
  const p = diffSchemas(await schema(sql('')), await schema(sql('ON DELETE SET NULL'))).tables.get('p');
  assert.deepEqual(changes(p), ['updated_by->u: ON DELETE NO ACTION → SET NULL']);
});

test('unchanged relationships are in no list', async () => {
  const books = diffSchemas(await schema(BASE), await schema(BASE, 'ALTER TABLE books ADD COLUMN x INT;')).tables.get('books');
  assert.deepEqual(books.relations, { removed: [], added: [], changed: [] });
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

test('a renamed table is compared with itself, and references to it follow the rename', async () => {
  const before = await schema('CREATE TABLE staff (id INTEGER PRIMARY KEY, name TEXT); CREATE TABLE shifts (id INT, staff_id INT REFERENCES staff);');
  const after = await schema('CREATE TABLE employees (id INTEGER PRIMARY KEY, name TEXT, email TEXT); CREATE TABLE shifts (id INT, staff_id INT REFERENCES employees);');
  const d = diffSchemas(applyRenames(before, [{ from: 'staff', to: 'employees' }]), after);
  assert.deepEqual([...d.tables.keys()], ['employees']);
  const t = d.tables.get('employees');
  assert.equal(t.status, 'changed');
  assert.equal(t.renamedFrom, 'staff');
  assert.deepEqual(t.notes, ['table renamed from staff', 'column email added']);
  // Without the rename, the same schemas are a removed and an added table.
  const plain = diffSchemas(before, after);
  assert.equal(plain.tables.get('staff').status, 'removed');
  assert.equal(plain.tables.get('employees').status, 'added');
  assert.equal(plain.tables.get('employees').renamedFrom, undefined);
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

test('postgres compares names exactly', async () => {
  const d = diffSchemas(await pgSchema('CREATE TABLE "Users" (id int);'), await pgSchema('CREATE TABLE users (id int);'));
  assert.equal(d.tables.get('Users').status, 'removed');
  assert.equal(d.tables.get('users').status, 'added');
  const s = diffSchemas(await schema('CREATE TABLE "Users" (id int);'), await schema('CREATE TABLE users (id int);'));
  assert.equal(s.hasChanges, false, 'SQLite does not');
});
