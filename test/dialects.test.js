import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadSchema } from '../src/dialects/index.js';
import { findChecks } from '../src/dialects/sqlite.js';
import { MigrationError, normalizeType } from '../src/model.js';
import { pgSchema, schema } from './helpers.js';

// The same schema in both dialects. Reading either must give the same common shape
// (apart from type names, which each database spells its own way).
const SQLITE = `
  CREATE TABLE authors (id INTEGER PRIMARY KEY, name TEXT NOT NULL, born INTEGER DEFAULT 0);
  CREATE TABLE books (
    id INTEGER PRIMARY KEY, title TEXT NOT NULL, isbn TEXT UNIQUE,
    author_id INTEGER NOT NULL REFERENCES authors (id) ON DELETE CASCADE,
    edition INTEGER, series TEXT,
    UNIQUE (title, edition));
  CREATE TABLE copies (branch INTEGER NOT NULL, no INTEGER NOT NULL, book_id INTEGER REFERENCES books (id) ON UPDATE SET NULL,
    PRIMARY KEY (branch, no));
  CREATE TABLE loans (id INTEGER PRIMARY KEY, branch INTEGER, no INTEGER,
    FOREIGN KEY (branch, no) REFERENCES copies (branch, no));
  CREATE INDEX books_series ON books (series);
  CREATE UNIQUE INDEX books_partial ON books (series) WHERE series IS NOT NULL;
  CREATE INDEX books_lower ON books (lower(title));`;
const POSTGRES = SQLITE.replace(/INTEGER PRIMARY KEY/g, 'integer PRIMARY KEY');

function shape(s) {
  return [...s.tables.values()].map((t) => ({
    name: t.name,
    columns: t.columns.map((c) => [c.name, c.notNull, c.pk, c.default]),
    foreignKeys: t.foreignKeys.map((f) => [f.columns.join(','), f.refTable, f.refColumns.join(','), f.onDelete, f.onUpdate]),
    indexes: t.indexes.map((i) => [i.columns?.join(',') ?? null, i.unique, i.partial]),
    uniques: t.uniques.map((u) => u.join(',')),
  }));
}

test('sqlite and postgres read into the same common shape', async () => {
  const s = await schema(SQLITE);
  const p = await pgSchema(POSTGRES);
  assert.deepEqual(shape(p), shape(s));
  assert.equal(s.dialect, 'sqlite');
  assert.equal(p.dialect, 'postgres');
  assert.deepEqual(
    shape(s).find((t) => t.name === 'books').indexes,
    [
      ['isbn', true, false],
      ['series', true, true],
      ['title,edition', true, false],
      ['series', false, false],
      [null, false, false],
    ],
  );
});

test('sqlite: implicit references, case-insensitive names, actions', async () => {
  const s = await schema(`
    CREATE TABLE Parent (a INT, b INT, PRIMARY KEY (a, b));
    CREATE TABLE child (id INTEGER PRIMARY KEY, pa INT, pb INT, FOREIGN KEY (pa, pb) REFERENCES parent ON DELETE SET NULL);`);
  assert.deepEqual(s.tables.get('child').foreignKeys, [
    { name: null, columns: ['pa', 'pb'], refTable: 'Parent', refColumns: ['a', 'b'], onDelete: 'SET NULL', onUpdate: 'NO ACTION' },
  ]);
  assert.equal(s.tables.get('Parent').columns[0].notNull, false, 'SQLite lets this primary key hold NULL');
});

test('sqlite: primary keys that can never be NULL', async () => {
  const s = await schema(`
    CREATE TABLE a (id INTEGER PRIMARY KEY);
    CREATE TABLE b (id integer PRIMARY KEY);
    CREATE TABLE c (id INT PRIMARY KEY);
    CREATE TABLE d (x TEXT, y TEXT, PRIMARY KEY (x, y)) WITHOUT ROWID;
    CREATE TABLE e (x INTEGER, y INTEGER, PRIMARY KEY (x, y));`);
  const nn = (t) => s.tables.get(t).columns.map((c) => c.notNull);
  assert.deepEqual(nn('a'), [true], 'INTEGER PRIMARY KEY is the rowid');
  assert.deepEqual(nn('b'), [true]);
  assert.deepEqual(nn('c'), [false], 'INT PRIMARY KEY is not the rowid');
  assert.deepEqual(nn('d'), [true, true], 'WITHOUT ROWID enforces NOT NULL');
  assert.deepEqual(nn('e'), [false, false], 'a composite key of an ordinary table is not the rowid');
});

test('postgres: names are case-sensitive', async () => {
  const p = await pgSchema('CREATE TABLE "Users" (id int PRIMARY KEY); CREATE TABLE users (id int PRIMARY KEY, "Name" text, name text);');
  assert.deepEqual([...p.tables.keys()], ['Users', 'users']);
  assert.deepEqual(p.tables.get('users').columns.map((c) => c.name), ['id', 'Name', 'name']);
});

test('sqlite: views, triggers, checks, generated columns and virtual tables are kept apart', async () => {
  const s = await schema(`
    CREATE TABLE t (a INT CHECK (a > 0), b INT GENERATED ALWAYS AS (a + 1), CONSTRAINT c CHECK (b <> ')'));
    CREATE VIEW v AS SELECT a FROM t;
    CREATE TRIGGER tr AFTER INSERT ON t BEGIN SELECT 1; END;
    CREATE VIRTUAL TABLE f USING fts5(x);`);
  assert.deepEqual([...s.tables.keys()], ['t'], 'virtual and shadow tables are not drawn');
  assert.deepEqual(s.tables.get('t').columns.map((c) => c.name), ['a']);
  assert.deepEqual(
    s.others.map((o) => `${o.kind}:${o.name}`),
    ["check constraint:t: CHECK (a > 0)", "check constraint:t: CHECK (b <> ')')", 'generated column:t.b', 'trigger:tr', 'view:v', 'virtual table:f'],
  );
});

test('postgres: schemas, generated columns, checks, views, triggers', async () => {
  const p = await pgSchema(`
    CREATE SCHEMA app;
    CREATE TABLE app.users (id int PRIMARY KEY, email text NOT NULL, lower_email text GENERATED ALWAYS AS (lower(email)) STORED,
      CONSTRAINT email_check CHECK (email <> ''));
    CREATE TABLE posts (id serial PRIMARY KEY, user_id int NOT NULL REFERENCES app.users ON DELETE CASCADE);
    CREATE VIEW v AS SELECT 1 AS one;
    CREATE FUNCTION f() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;
    CREATE TRIGGER tr BEFORE INSERT ON posts FOR EACH ROW EXECUTE FUNCTION f();`);
  assert.deepEqual([...p.tables.keys()], ['app.users', 'posts']);
  const posts = p.tables.get('posts');
  assert.deepEqual(posts.columns[0], { name: 'id', type: 'integer', notNull: true, pk: 1, default: "nextval('posts_id_seq'::regclass)" });
  assert.deepEqual(posts.foreignKeys[0], {
    name: 'posts_user_id_fkey', columns: ['user_id'], refTable: 'app.users', refColumns: ['id'], onDelete: 'CASCADE', onUpdate: 'NO ACTION',
  });
  assert.deepEqual(p.others.map((o) => `${o.kind}:${o.name}`), [
    'check constraint:app.users: email_check',
    'generated column:app.users.lower_email',
    'trigger:posts: tr',
    'view:v',
  ]);
});

test('a failing migration names the file', async () => {
  for (const dialect of ['sqlite', 'postgres']) {
    await assert.rejects(
      loadSchema(dialect, [
        { name: '001.sql', sql: 'CREATE TABLE a (id INT);' },
        { name: '002.sql', sql: 'ALTER TABLE nope ADD COLUMN c INT;' },
      ]),
      (err) => err instanceof MigrationError && err.file === '002.sql',
    );
  }
  await assert.rejects(loadSchema('mysql', []), /Unsupported dialect "mysql"/);
});

test('finds CHECK expressions outside strings and comments', () => {
  assert.deepEqual(findChecks("CREATE TABLE t (a CHECK(a>0), b TEXT DEFAULT 'CHECK (x)' /* CHECK (y) */, CHECK ( (a) < \"check\" ))"), [
    'a>0',
    '(a) < "check"',
  ]);
});

test('keeps the declared type as written', () => {
  assert.equal(normalizeType(' numeric(10, 2) '), 'numeric(10, 2)');
  assert.equal(normalizeType(null), '');
});
