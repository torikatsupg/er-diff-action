import { describe, expect, it } from 'vitest'
import { DIALECT } from '../schema/const.ts'
import { loadSchema } from '../schema/load.ts'
import { createNameRules } from '../schema/name.ts'
import type { Schema } from '../schema/type.ts'
import { buildKeyLabels } from './keyLabels.ts'
import type { KeyLabels } from './type.ts'

const loadSqlite = (...sql: string[]) =>
  loadSchema(
    DIALECT.SQLITE,
    sql.map((s, i) => ({ name: `${String(i).padStart(3, '0')}.sql`, sql: s })),
  )

const sqliteNames = createNameRules(DIALECT.SQLITE)

const getTable = (schema: Schema, name: string) => {
  const table = schema.tables.get(name)
  if (!table) {
    throw new Error(`table ${name} is missing from the test SQL`)
  }
  return table
}

const listLabels = (labels: KeyLabels) =>
  Object.fromEntries([...labels.columns].map(([key, marks]) => [key, marks.map((m) => m.label)]))

describe('buildKeyLabels', () => {
  it('does not number single keys', async () => {
    const schema = await loadSqlite(
      'CREATE TABLE p (id INTEGER PRIMARY KEY); CREATE TABLE c (id INTEGER PRIMARY KEY, p_id INT REFERENCES p, code TEXT UNIQUE, n INT); CREATE INDEX c_n ON c (n);',
    )
    const labels = buildKeyLabels(getTable(schema, 'c'), sqliteNames)

    expect(listLabels(labels)).toEqual({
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
    const labels = buildKeyLabels(getTable(schema, 'c'), sqliteNames)

    expect(listLabels(labels)).toEqual({
      a: ['FK1', 'UQ1'],
      b: ['FK1'],
      created_by: ['FK2'],
      x: ['UQ2', 'IX*'],
      y: ['UQ2'],
    })
    expect(labels.foreignKeys).toEqual(['FK1', 'FK2'])
    expect(listLabels(buildKeyLabels(getTable(schema, 'p'), sqliteNames))).toEqual({
      a: ['PK'],
      b: ['PK'],
    })
  })

  it('marks partial unique indexes UQ* and lets expression indexes mark no column', async () => {
    const schema = await loadSqlite(`
      CREATE TABLE u (id INTEGER PRIMARY KEY, email TEXT, deleted_at TEXT);
      CREATE UNIQUE INDEX u_live ON u (email) WHERE deleted_at IS NULL;
      CREATE UNIQUE INDEX u_lower ON u (lower(email));`)
    const labels = buildKeyLabels(getTable(schema, 'u'), sqliteNames)

    expect(listLabels(labels)).toEqual({
      id: ['PK'],
      email: ['UQ1*'],
      deleted_at: [],
    })
    expect(labels.indexes).toEqual(['UQ1*', 'UQ2'])
  })
})
