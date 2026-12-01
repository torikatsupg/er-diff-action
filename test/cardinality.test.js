import { test } from 'node:test';
import assert from 'node:assert/strict';
import { relationEnds, SYMBOLS } from '../src/cardinality.js';
import { schema } from './helpers.js';

function ends(sql, table) {
  const t = schema('CREATE TABLE p (id INTEGER PRIMARY KEY, a INT, b INT, UNIQUE (a, b));', sql).tables.get(table);
  return relationEnds(t, t.foreignKeys[0]);
}

test('NOT NULL, non-unique FK: exactly one parent, zero or more children', () => {
  assert.deepEqual(ends('CREATE TABLE c (id INTEGER PRIMARY KEY, p_id INT NOT NULL REFERENCES p);', 'c'), {
    parent: 'one',
    child: 'zeroOrMore',
  });
});

test('nullable FK: zero or one parent', () => {
  assert.deepEqual(ends('CREATE TABLE c (id INTEGER PRIMARY KEY, p_id INT REFERENCES p);', 'c'), {
    parent: 'zeroOrOne',
    child: 'zeroOrMore',
  });
});

test('unique FK: zero or one child', () => {
  assert.deepEqual(ends('CREATE TABLE c (id INTEGER PRIMARY KEY, p_id INT NOT NULL UNIQUE REFERENCES p);', 'c'), {
    parent: 'one',
    child: 'zeroOrOne',
  });
});

test('FK that is the primary key: one-to-one', () => {
  assert.deepEqual(ends('CREATE TABLE c (p_id INTEGER PRIMARY KEY REFERENCES p);', 'c'), {
    parent: 'one',
    child: 'zeroOrOne',
  });
});

test('composite FK: required only if every column is NOT NULL; unique if a unique key is within it', () => {
  assert.deepEqual(ends('CREATE TABLE c (x INT NOT NULL, y INT, FOREIGN KEY (x, y) REFERENCES p (a, b));', 'c'), {
    parent: 'zeroOrOne',
    child: 'zeroOrMore',
  });
  assert.deepEqual(
    ends('CREATE TABLE c (x INT NOT NULL, y INT NOT NULL, PRIMARY KEY (x, y), FOREIGN KEY (x, y) REFERENCES p (a, b));', 'c'),
    { parent: 'one', child: 'zeroOrOne' },
  );
  assert.deepEqual(
    ends('CREATE TABLE c (x INT NOT NULL UNIQUE, y INT NOT NULL, FOREIGN KEY (x, y) REFERENCES p (a, b));', 'c'),
    { parent: 'one', child: 'zeroOrOne' },
  );
  assert.deepEqual(
    ends('CREATE TABLE c (x INT NOT NULL, y INT NOT NULL, z INT, UNIQUE (x, y, z), FOREIGN KEY (x, y) REFERENCES p (a, b));', 'c'),
    { parent: 'one', child: 'zeroOrMore' },
    'a unique key wider than the FK does not make the FK unique',
  );
});

test('every symbol maps to a Graphviz crow\'s foot arrow', () => {
  assert.deepEqual(SYMBOLS, { one: 'teetee', zeroOrOne: 'teeodot', oneOrMore: 'crowtee', zeroOrMore: 'crowodot' });
});
