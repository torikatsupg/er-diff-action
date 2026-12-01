import { test } from 'node:test';
import assert from 'node:assert/strict';
import { effectiveRenames, findRenames, identifier, statements } from '../src/renames.js';
import { pgSchema, schema } from './helpers.js';

test('splits statements, skipping comments, strings and dollar-quoted bodies', () => {
  assert.deepEqual(
    statements(`-- ALTER TABLE a RENAME TO b;
      CREATE TABLE "x;y" (a TEXT DEFAULT ';'); /* ; */ ALTER TABLE t RENAME TO u;
      CREATE FUNCTION f() RETURNS int AS $body$ BEGIN ALTER TABLE q RENAME TO r; END $body$ LANGUAGE plpgsql`),
    [`CREATE TABLE "x;y" (a TEXT DEFAULT ';')`, 'ALTER TABLE t RENAME TO u', 'CREATE FUNCTION f() RETURNS int AS   LANGUAGE plpgsql'],
  );
});

test('reads identifiers as the database does', () => {
  assert.equal(identifier('Staff', 'sqlite'), 'Staff');
  assert.equal(identifier('Staff', 'postgres'), 'staff');
  assert.equal(identifier('"Staff"', 'postgres'), 'Staff');
  assert.equal(identifier('[my table]', 'sqlite'), 'my table');
  assert.equal(identifier('`a``b`', 'sqlite'), 'a`b');
  assert.equal(identifier('public.staff', 'postgres'), 'staff');
  assert.equal(identifier('app.staff', 'postgres'), 'app.staff');
});

test('finds renames in order and joins chains', () => {
  const files = [
    { name: '1.sql', sql: 'ALTER TABLE staff RENAME TO people; alter  table  IF EXISTS ONLY "Old" rename to "New";' },
    { name: '2.sql', sql: 'ALTER TABLE people RENAME TO employees; ALTER TABLE t RENAME COLUMN a TO b; ALTER TABLE x RENAME TO x;' },
  ];
  assert.deepEqual(findRenames(files, 'postgres'), [
    { from: 'staff', to: 'employees' },
    { from: 'Old', to: 'New' },
  ]);
  assert.deepEqual(findRenames([{ name: 'a.sql', sql: 'ALTER TABLE app.staff RENAME TO employees;' }], 'postgres'), [
    { from: 'app.staff', to: 'app.employees' },
  ]);
});

test('keeps only renames that explain the schemas; a rebuilt table is not a rename', async () => {
  const sql = `
    CREATE TABLE books_new (id INTEGER PRIMARY KEY, title TEXT NOT NULL);
    INSERT INTO books_new SELECT id, title FROM books;
    DROP TABLE books;
    ALTER TABLE books_new RENAME TO books;
    ALTER TABLE staff RENAME TO employees;`;
  const before = await schema('CREATE TABLE books (id INTEGER PRIMARY KEY, title TEXT); CREATE TABLE staff (id INT);');
  const after = await schema('CREATE TABLE books (id INTEGER PRIMARY KEY, title TEXT); CREATE TABLE staff (id INT);', sql);
  assert.deepEqual(effectiveRenames(findRenames([{ name: '2.sql', sql }], 'sqlite'), before, after), [{ from: 'staff', to: 'employees' }]);
});

test('works for postgres schemas', async () => {
  const sql = 'ALTER TABLE staff RENAME TO employees;';
  const before = await pgSchema('CREATE TABLE staff (id int PRIMARY KEY);');
  const after = await pgSchema('CREATE TABLE staff (id int PRIMARY KEY);', sql);
  assert.deepEqual(effectiveRenames(findRenames([{ name: '2.sql', sql }], 'postgres'), before, after), [{ from: 'staff', to: 'employees' }]);
});
