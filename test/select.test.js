import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffSchemas } from '../src/diff.js';
import { selectTables } from '../src/select.js';
import { schema } from './helpers.js';

const BASE = `
  CREATE TABLE a (id INTEGER PRIMARY KEY);
  CREATE TABLE b (id INTEGER PRIMARY KEY, a_id INT REFERENCES a);
  CREATE TABLE c (id INTEGER PRIMARY KEY, b_id INT REFERENCES b);
  CREATE TABLE lone (id INTEGER PRIMARY KEY);`;

test('related scope keeps changed tables and their direct FK neighbours', () => {
  const before = schema(BASE);
  const after = schema(BASE, 'ALTER TABLE b ADD COLUMN x INT;');
  const sel = selectTables(before, after, diffSchemas(before, after), { scope: 'related', maxTables: 40 });
  assert.deepEqual([...sel.tables], ['b', 'a', 'c']);
  assert.equal(sel.omitted, 0);
});

test('neighbours through a removed foreign key are kept', () => {
  const before = schema(BASE);
  const after = schema(BASE.replace('a_id INT REFERENCES a', 'a_id INT'));
  const sel = selectTables(before, after, diffSchemas(before, after), { scope: 'related', maxTables: 40 });
  assert.ok(sel.tables.has('a'));
  assert.ok(!sel.tables.has('lone'));
});

test('all scope keeps every table, changed tables first under the limit', () => {
  const before = schema(BASE);
  const after = schema(BASE, 'ALTER TABLE lone ADD COLUMN x INT;');
  const d = diffSchemas(before, after);
  assert.equal(selectTables(before, after, d, { scope: 'all', maxTables: 40 }).tables.size, 4);
  const sel = selectTables(before, after, d, { scope: 'all', maxTables: 2 });
  assert.deepEqual([...sel.tables], ['lone', 'a']);
  assert.equal(sel.total, 4);
  assert.equal(sel.omitted, 2);
});
