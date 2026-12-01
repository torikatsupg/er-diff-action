import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadSchema, normalizeType } from '../src/schema.js';
import { schema } from './helpers.js';

test('reads columns, primary keys, defaults and unique indexes', () => {
  const s = schema(`
    CREATE TABLE a (id INTEGER PRIMARY KEY, code text  NOT NULL UNIQUE, n int DEFAULT 0, x, y);
    CREATE UNIQUE INDEX a_xy ON a (x, y);
    CREATE UNIQUE INDEX a_partial ON a (n) WHERE n > 0;
    CREATE INDEX a_plain ON a (n);`);
  const a = s.tables.get('a');
  assert.deepEqual(
    a.columns.map((c) => [c.name, c.type, c.notNull, c.pk, c.default]),
    [
      ['id', 'INTEGER', false, 1, null],
      ['code', 'TEXT', true, 0, null],
      ['n', 'INT', false, 0, '0'],
      ['x', '', false, 0, null],
      ['y', '', false, 0, null],
    ],
  );
  assert.deepEqual(
    a.uniques.map((u) => u.join(',')).sort(),
    ['code', 'id', 'x,y'],
    'partial and non-unique indexes are ignored',
  );
});

test('reads composite and implicit foreign keys, resolving names case-insensitively', () => {
  const s = schema(`
    CREATE TABLE Parent (a INT, b INT, PRIMARY KEY (a, b));
    CREATE TABLE child (id INTEGER PRIMARY KEY, pa INT, pb INT,
      FOREIGN KEY (pa, pb) REFERENCES parent);
    CREATE TABLE other (id INTEGER PRIMARY KEY, p INT REFERENCES PARENT (A));`);
  assert.deepEqual(s.tables.get('child').foreignKeys, [{ columns: ['pa', 'pb'], refTable: 'Parent', refColumns: ['a', 'b'] }]);
  assert.deepEqual(s.tables.get('other').foreignKeys, [{ columns: ['p'], refTable: 'Parent', refColumns: ['a'] }]);
});

test('applies files in the given order and reports the failing file', () => {
  assert.throws(
    () => loadSchema([{ name: '001.sql', sql: 'CREATE TABLE a (id INT);' }, { name: '002.sql', sql: 'ALTER TABLE nope ADD c INT;' }]),
    /002\.sql/,
  );
  const s = loadSchema([
    { name: '001.sql', sql: 'CREATE TABLE a (id INT);' },
    { name: '002.sql', sql: 'ALTER TABLE a ADD COLUMN b TEXT; DROP TABLE IF EXISTS gone;' },
  ]);
  assert.deepEqual(s.tables.get('a').columns.map((c) => c.name), ['id', 'b']);
});

test('ignores internal sqlite tables and orders tables by name', () => {
  const s = schema('CREATE TABLE b (id INTEGER PRIMARY KEY AUTOINCREMENT); CREATE TABLE a (id INT);');
  assert.deepEqual([...s.tables.keys()], ['a', 'b']);
});

test('normalizes type spelling', () => {
  assert.equal(normalizeType(' numeric ( 10 ,  2 ) '), 'NUMERIC(10,2)');
  assert.equal(normalizeType('varchar(255)'), 'VARCHAR(255)');
  assert.equal(normalizeType(null), '');
});
