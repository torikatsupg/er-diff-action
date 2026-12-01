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

test('related scope keeps changed tables and their direct FK neighbours', async () => {
  const before = await schema(BASE);
  const after = await schema(BASE, 'ALTER TABLE b ADD COLUMN x INT;');
  assert.deepEqual([...selectTables(before, after, diffSchemas(before, after), 'related')], ['a', 'b', 'c']);
});

test('neighbours through a removed foreign key are kept', async () => {
  const before = await schema(BASE);
  const after = await schema(BASE.replace('a_id INT REFERENCES a', 'a_id INT'));
  const sel = selectTables(before, after, diffSchemas(before, after), 'related');
  assert.ok(sel.has('a'));
  assert.ok(!sel.has('lone'));
});

test('all scope keeps every table', async () => {
  const before = await schema(BASE);
  const after = await schema(BASE, 'ALTER TABLE lone ADD COLUMN x INT;');
  assert.equal(selectTables(before, after, diffSchemas(before, after), 'all').size, 4);
});
