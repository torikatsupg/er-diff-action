import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffSchemas } from '../src/diff.js';
import { emptySchema } from '../src/schema.js';
import { schema } from './helpers.js';

const BASE = `
  CREATE TABLE authors (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
  CREATE TABLE publishers (id INTEGER PRIMARY KEY, name TEXT);
  CREATE TABLE books (id INTEGER PRIMARY KEY, title TEXT NOT NULL, price INTEGER,
    author_id INTEGER NOT NULL REFERENCES authors (id), imprint_id INTEGER REFERENCES publishers (id));
  CREATE TABLE gone (id INTEGER PRIMARY KEY);`;

test('identical schemas have no changes', () => {
  const d = diffSchemas(schema(BASE), schema(BASE));
  assert.equal(d.hasChanges, false);
  assert.equal(d.tables.size, 0);
});

test('table and column additions and removals', () => {
  const d = diffSchemas(
    schema(BASE),
    schema(BASE, 'DROP TABLE gone; CREATE TABLE fresh (id INT); ALTER TABLE authors ADD COLUMN born INT; ALTER TABLE books DROP COLUMN price;'),
  );
  assert.equal(d.tables.get('gone').status, 'removed');
  assert.equal(d.tables.get('gone').columns.get('id'), 'removed');
  assert.equal(d.tables.get('fresh').status, 'added');
  assert.equal(d.tables.get('authors').status, 'changed');
  assert.equal(d.tables.get('authors').columns.get('born'), 'added');
  assert.equal(d.tables.get('books').columns.get('price'), 'removed');
  assert.equal(d.tables.has('publishers'), false);
});

test('type, nullability, default and key changes mark the column as changed', () => {
  const before = schema('CREATE TABLE t (id INTEGER PRIMARY KEY, a INTEGER, b TEXT, c INT DEFAULT 1, d TEXT, e INT, f INT);');
  const after = schema('CREATE TABLE t (id INTEGER PRIMARY KEY, a NUMERIC(10,2), b TEXT NOT NULL, c INT DEFAULT 2, d TEXT UNIQUE, e int, f INT REFERENCES t);');
  const t = diffSchemas(before, after).tables.get('t');
  assert.equal(t.columns.get('a'), 'changed');
  assert.equal(t.columns.get('b'), 'changed');
  assert.equal(t.columns.get('c'), 'changed');
  assert.equal(t.columns.get('d'), 'changed');
  assert.equal(t.columns.get('f'), 'changed', 'becoming a foreign key is a key change');
  assert.equal(t.columns.has('e'), false, 'type case does not count as a change');
  assert.equal(t.columns.has('id'), false);
  assert.ok(t.notes.some((n) => n.includes('INTEGER → NUMERIC(10,2)')));
});

const rels = (list) => list.map((fk) => `${fk.columns.join(',')}->${fk.refTable}`);

test('re-pointing a foreign key: the old relation is removed and the new one added', () => {
  const after = schema(BASE.replace('REFERENCES publishers (id)', 'REFERENCES imprints (id)'), 'CREATE TABLE imprints (id INTEGER PRIMARY KEY);');
  const books = diffSchemas(schema(BASE), after).tables.get('books');
  assert.deepEqual(rels(books.relations.removed), ['imprint_id->publishers']);
  assert.deepEqual(rels(books.relations.added), ['imprint_id->imprints']);
  assert.equal(books.columns.size, 0, 'the column itself is unchanged; only the line changes');
  assert.ok(books.notes.includes('foreign key (imprint_id) now references imprints(id)'));
});

test('a cardinality change (nullability of the FK column) replaces the relation', () => {
  const after = schema(BASE.replace('imprint_id INTEGER REFERENCES', 'imprint_id INTEGER NOT NULL REFERENCES'));
  const books = diffSchemas(schema(BASE), after).tables.get('books');
  assert.deepEqual(rels(books.relations.removed), ['imprint_id->publishers']);
  assert.deepEqual(rels(books.relations.added), ['imprint_id->publishers']);
  assert.equal(books.columns.get('imprint_id'), 'changed');
  assert.ok(books.notes.some((n) => n.includes('zero or more to zero or one → zero or more to exactly one')));
});

test('changing the referencing columns replaces the relation', () => {
  const before = schema('CREATE TABLE p (id INTEGER PRIMARY KEY); CREATE TABLE c (a INT REFERENCES p, b INT);');
  const after = schema('CREATE TABLE p (id INTEGER PRIMARY KEY); CREATE TABLE c (a INT, b INT REFERENCES p);');
  const c = diffSchemas(before, after).tables.get('c');
  assert.deepEqual(rels(c.relations.removed), ['a->p']);
  assert.deepEqual(rels(c.relations.added), ['b->p']);
});

test('unchanged relations are in neither list', () => {
  const after = schema(BASE, 'ALTER TABLE books ADD COLUMN x INT;');
  const books = diffSchemas(schema(BASE), after).tables.get('books');
  assert.deepEqual(books.relations, { removed: [], added: [] });
});

test('composite foreign keys are added and removed as one relation', () => {
  const before = schema(
    'CREATE TABLE copies (branch INT, no INT, PRIMARY KEY (branch, no)); CREATE TABLE loans (id INTEGER PRIMARY KEY, book INT);',
  );
  const after = schema(
    'CREATE TABLE copies (branch INT, no INT, PRIMARY KEY (branch, no));',
    'CREATE TABLE loans (id INTEGER PRIMARY KEY, branch INT NOT NULL, no INT NOT NULL, FOREIGN KEY (branch, no) REFERENCES copies (branch, no));',
  );
  const loans = diffSchemas(before, after).tables.get('loans');
  assert.deepEqual(rels(loans.relations.added), ['branch,no->copies']);
  assert.equal(loans.columns.get('book'), 'removed');
  assert.equal(loans.columns.get('branch'), 'added');
});

test('composite unique changes are reported, and change the UK marker of columns that gain or lose it', () => {
  const before = schema('CREATE TABLE t (a INT, b INT, c INT, UNIQUE (a, b));');
  const after = schema('CREATE TABLE t (a INT, b INT, c INT, UNIQUE (a, c));');
  const t = diffSchemas(before, after).tables.get('t');
  assert.equal(t.status, 'changed');
  assert.deepEqual(t.notes.filter((n) => n.startsWith('unique')), ['unique (a, c) added', 'unique (a, b) removed']);
  assert.equal(t.columns.get('b'), 'changed');
  assert.equal(t.columns.get('c'), 'changed');
  assert.equal(t.columns.has('a'), false, 'a is UK on both sides');
});

test('an empty base marks every table as added', () => {
  const d = diffSchemas(emptySchema(), schema(BASE));
  assert.deepEqual([...d.tables.values()].map((t) => t.status), ['added', 'added', 'added', 'added']);
});

test('table names are compared case-insensitively', () => {
  const d = diffSchemas(schema('CREATE TABLE Books (id INT);'), schema('CREATE TABLE books (id INT);'));
  assert.equal(d.hasChanges, false);
});
