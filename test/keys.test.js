import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keyLabels, keySignature } from '../src/keys.js';
import { schema } from './helpers.js';

test('single keys are not numbered', async () => {
  const s = await schema('CREATE TABLE p (id INTEGER PRIMARY KEY); CREATE TABLE c (id INTEGER PRIMARY KEY, p_id INT REFERENCES p, code TEXT UNIQUE, n INT); CREATE INDEX c_n ON c (n);');
  const l = keyLabels(s.tables.get('c'));
  assert.deepEqual(Object.fromEntries(l.columns), { id: ['PK'], p_id: ['FK'], code: ['UQ'], n: ['IX'] });
});

test('composite and repeated keys are numbered so columns that belong together share a number', async () => {
  const s = await schema(`
    CREATE TABLE p (a INT, b INT, PRIMARY KEY (a, b));
    CREATE TABLE u (id INTEGER PRIMARY KEY);
    CREATE TABLE c (a INT, b INT, created_by INT REFERENCES u, x INT, y INT,
      FOREIGN KEY (a, b) REFERENCES p, UNIQUE (x, y), UNIQUE (a));
    CREATE INDEX c_x ON c (x) WHERE x > 0;`);
  const l = keyLabels(s.tables.get('c'));
  assert.deepEqual(Object.fromEntries(l.columns), {
    a: ['FK1', 'UQ1'],
    b: ['FK1'],
    created_by: ['FK2'],
    x: ['UQ2', 'IX*'],
    y: ['UQ2'],
  });
  assert.deepEqual(l.foreignKeys, ['FK1', 'FK2']);
  assert.deepEqual(Object.fromEntries(keyLabels(s.tables.get('p')).columns), { a: ['PK'], b: ['PK'] });
});

test('key signatures ignore numbering and indexes', async () => {
  const one = await schema('CREATE TABLE u (id INTEGER PRIMARY KEY); CREATE TABLE c (a INT REFERENCES u, b INT);');
  const two = await schema('CREATE TABLE u (id INTEGER PRIMARY KEY); CREATE TABLE c (a INT REFERENCES u, b INT REFERENCES u); CREATE INDEX ca ON c (a);');
  const sig = (s, col) => keySignature(s.tables.get('c'), s.tables.get('c').columns.find((c) => c.name === col));
  assert.equal(sig(one, 'a'), sig(two, 'a'), 'FK → FK1 and a new index are not key changes');
  assert.notEqual(sig(one, 'b'), sig(two, 'b'));
});

test('partial unique indexes are UQ*, expression indexes mark no column', async () => {
  const s = await schema(`
    CREATE TABLE u (id INTEGER PRIMARY KEY, email TEXT, deleted_at TEXT);
    CREATE UNIQUE INDEX u_live ON u (email) WHERE deleted_at IS NULL;
    CREATE UNIQUE INDEX u_lower ON u (lower(email));`);
  const l = keyLabels(s.tables.get('u'));
  assert.deepEqual(Object.fromEntries(l.columns), { id: ['PK'], email: ['UQ1*'], deleted_at: [] });
  assert.deepEqual(l.indexes, ['UQ1*', 'UQ2']);
  const t = s.tables.get('u');
  assert.equal(keySignature(t, t.columns[1]), 'UQ*(email)', 'a partial unique key is a key');
  assert.deepEqual(t.uniques, [['id']], 'but it does not make the column unique for cardinality');
});
