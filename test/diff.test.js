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
  const before = schema('CREATE TABLE t (id INTEGER PRIMARY KEY, a INTEGER, b TEXT, c INT DEFAULT 1, d TEXT, e INT);');
  const after = schema('CREATE TABLE t (id INTEGER PRIMARY KEY, a NUMERIC(10,2), b TEXT NOT NULL, c INT DEFAULT 2, d TEXT UNIQUE, e int);');
  const t = diffSchemas(before, after).tables.get('t');
  assert.equal(t.columns.get('a'), 'changed');
  assert.equal(t.columns.get('b'), 'changed');
  assert.equal(t.columns.get('c'), 'changed');
  assert.equal(t.columns.get('d'), 'changed');
  assert.equal(t.columns.has('e'), false, 'type case does not count as a change');
  assert.equal(t.columns.has('id'), false);
  assert.ok(t.notes.some((n) => n.includes('INTEGER → NUMERIC(10,2)')));
});

test('re-pointing a foreign key changes the relation and its column', () => {
  const after = schema(BASE.replace('REFERENCES publishers (id)', 'REFERENCES imprints (id)'), 'CREATE TABLE imprints (id INTEGER PRIMARY KEY);');
  const books = diffSchemas(schema(BASE), after).tables.get('books');
  assert.equal(books.relations.get('imprint_id'), 'changed');
  assert.equal(books.columns.get('imprint_id'), 'changed');
  assert.equal(books.columns.has('author_id'), false);
});

test('a cardinality change (nullability of the FK column) changes the relation', () => {
  const after = schema(BASE.replace('imprint_id INTEGER REFERENCES', 'imprint_id INTEGER NOT NULL REFERENCES'));
  const books = diffSchemas(schema(BASE), after).tables.get('books');
  assert.equal(books.relations.get('imprint_id'), 'changed');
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
  assert.equal(loans.relations.get('branch,no'), 'added');
  assert.equal(loans.columns.get('book'), 'removed');
  assert.equal(loans.columns.get('branch'), 'added');
});

test('composite unique changes mark the columns involved', () => {
  const before = schema('CREATE TABLE t (a INT, b INT, c INT, UNIQUE (a, b));');
  const after = schema('CREATE TABLE t (a INT, b INT, c INT, UNIQUE (a, c));');
  const t = diffSchemas(before, after).tables.get('t');
  assert.equal(t.status, 'changed');
  assert.equal(t.columns.get('b'), 'changed');
  assert.equal(t.columns.get('c'), 'changed');
});

test('an empty base marks every table as added', () => {
  const d = diffSchemas(emptySchema(), schema(BASE));
  assert.deepEqual([...d.tables.values()].map((t) => t.status), ['added', 'added', 'added', 'added']);
});

test('table names are compared case-insensitively', () => {
  const d = diffSchemas(schema('CREATE TABLE Books (id INT);'), schema('CREATE TABLE books (id INT);'));
  assert.equal(d.hasChanges, false);
});
