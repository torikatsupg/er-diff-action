import { describe, expect, it } from 'vitest'
import { DIALECT } from '../schema/const.ts'
import { loadSchema } from '../schema/load.ts'
import type { Schema } from '../schema/type.ts'
import { buildKeyLabels, buildKeySignature } from './keys.ts'

const loadSqlite = (...sql: string[]) =>
  loadSchema(
    DIALECT.SQLITE,
    sql.map((s, i) => ({ name: `${String(i).padStart(3, '0')}.sql`, sql: s })),
  )

const getTable = (schema: Schema, name: string) => {
  const table = schema.tables.get(name)
  if (!table) {
    throw new Error(`table ${name} is missing from the test SQL`)
  }
  return table
}

describe('buildKeyLabels', () => {
  it('does not number single keys', async () => {
    const schema = await loadSqlite(
      'CREATE TABLE p (id INTEGER PRIMARY KEY); CREATE TABLE c (id INTEGER PRIMARY KEY, p_id INT REFERENCES p, code TEXT UNIQUE, n INT); CREATE INDEX c_n ON c (n);',
    )
    const labels = buildKeyLabels(getTable(schema, 'c'))

    expect(Object.fromEntries(labels.columns)).toEqual({
      id: ['PK'],
      p_id: ['FK'],
      code: ['UQ'],
      n: ['IX'],
    })
  })

  it('numbers composite and repeated keys so columns that belong together share a number', async () => {
    const schema = await loadSqlite(`
      CREATE TABLE p (a INT, b INT, PRIMARY KEY (a, b));
      CREATE TABLE u (id INTEGER PRIMARY KEY);
      CREATE TABLE c (a INT, b INT, created_by INT REFERENCES u, x INT, y INT,
        FOREIGN KEY (a, b) REFERENCES p, UNIQUE (x, y), UNIQUE (a));
      CREATE INDEX c_x ON c (x) WHERE x > 0;`)
    const labels = buildKeyLabels(getTable(schema, 'c'))

    expect(Object.fromEntries(labels.columns)).toEqual({
      a: ['FK1', 'UQ1'],
      b: ['FK1'],
      created_by: ['FK2'],
      x: ['UQ2', 'IX*'],
      y: ['UQ2'],
    })
    expect(labels.foreignKeys).toEqual(['FK1', 'FK2'])
    expect(Object.fromEntries(buildKeyLabels(getTable(schema, 'p')).columns)).toEqual({
      a: ['PK'],
      b: ['PK'],
    })
  })

  it('marks partial unique indexes UQ* and lets expression indexes mark no column', async () => {
    const schema = await loadSqlite(`
      CREATE TABLE u (id INTEGER PRIMARY KEY, email TEXT, deleted_at TEXT);
      CREATE UNIQUE INDEX u_live ON u (email) WHERE deleted_at IS NULL;
      CREATE UNIQUE INDEX u_lower ON u (lower(email));`)
    const labels = buildKeyLabels(getTable(schema, 'u'))

    expect(Object.fromEntries(labels.columns)).toEqual({
      id: ['PK'],
      email: ['UQ1*'],
      deleted_at: [],
    })
    expect(labels.indexes).toEqual(['UQ1*', 'UQ2'])
  })
})

describe('buildKeySignature', () => {
  const signatureOf = (schema: Schema, column: string) => {
    const table = getTable(schema, 'c')
    const found = table.columns.find((c) => c.name === column)
    if (!found) {
      throw new Error(`column ${column} is missing from the test SQL`)
    }
    return buildKeySignature(table, found)
  }

  it('ignores numbering and ordinary indexes', async () => {
    const one = await loadSqlite(
      'CREATE TABLE u (id INTEGER PRIMARY KEY); CREATE TABLE c (a INT REFERENCES u, b INT);',
    )
    const two = await loadSqlite(
      'CREATE TABLE u (id INTEGER PRIMARY KEY); CREATE TABLE c (a INT REFERENCES u, b INT REFERENCES u); CREATE INDEX ca ON c (a);',
    )

    // FK → FK1 and a new index are not key changes, a new FK is.
    expect(signatureOf(one, 'a')).toBe(signatureOf(two, 'a'))
    expect(signatureOf(one, 'b')).not.toBe(signatureOf(two, 'b'))
  })

  it('treats a partial unique index as a key without making the column unique', async () => {
    const schema = await loadSqlite(`
      CREATE TABLE c (id INTEGER PRIMARY KEY, email TEXT, deleted_at TEXT);
      CREATE UNIQUE INDEX c_live ON c (email) WHERE deleted_at IS NULL;`)

    expect(signatureOf(schema, 'email')).toBe('UQ*(email)')
    expect(getTable(schema, 'c').uniques).toEqual([['id']])
  })
})
