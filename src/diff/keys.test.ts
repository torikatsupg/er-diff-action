import { describe, expect, it } from 'vitest'
import { DIALECT } from '../schema/const.ts'
import { loadSchema } from '../schema/load.ts'
import { createNameRules } from '../schema/name.ts'
import type { Schema } from '../schema/type.ts'
import { buildKeySignature } from './keys.ts'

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

describe('buildKeySignature', () => {
  const signatureOf = (schema: Schema, column: string) => {
    const table = getTable(schema, 'c')
    const found = table.columns.find((c) => c.name === column)
    if (!found) {
      throw new Error(`column ${column} is missing from the test SQL`)
    }
    return buildKeySignature(table, found, createNameRules(DIALECT.SQLITE))
  }

  it('ignores numbering and ordinary indexes', async () => {
    const one = await loadSqlite(
      'CREATE TABLE u (id INTEGER PRIMARY KEY); CREATE TABLE c (a INT REFERENCES u, b INT);',
    )
    const two = await loadSqlite(
      'CREATE TABLE u (id INTEGER PRIMARY KEY); CREATE TABLE c (a INT REFERENCES u, b INT REFERENCES u); CREATE INDEX ca ON c (a);',
    )

    // Another foreign key in the table and a new index are not key changes, a new FK is.
    expect(signatureOf(one, 'a')).toBe(signatureOf(two, 'a'))
    expect(signatureOf(one, 'b')).not.toBe(signatureOf(two, 'b'))
  })

  it('tells foreign keys on the same columns apart by the table they point at', async () => {
    const sql = (target: string) =>
      `CREATE TABLE u (id INTEGER PRIMARY KEY); CREATE TABLE v (id INTEGER PRIMARY KEY); CREATE TABLE c (a INT REFERENCES ${target});`

    expect(signatureOf(await loadSqlite(sql('u')), 'a')).toBe('FK(a) to u')
    expect(signatureOf(await loadSqlite(sql('v')), 'a')).toBe('FK(a) to v')
    expect(
      signatureOf(
        await loadSqlite(
          'CREATE TABLE u (id INTEGER PRIMARY KEY); CREATE TABLE c (a INT UNIQUE REFERENCES u);',
        ),
        'a',
      ),
    ).toBe('FK(a) to u, UQ(a)')
  })

  it('treats a partial unique index as a key without making the column unique', async () => {
    const schema = await loadSqlite(`
      CREATE TABLE c (id INTEGER PRIMARY KEY, email TEXT, deleted_at TEXT);
      CREATE UNIQUE INDEX c_live ON c (email) WHERE deleted_at IS NULL;`)

    expect(signatureOf(schema, 'email')).toBe('UQ*(email)')
    expect(getTable(schema, 'c').uniques).toEqual([['id']])
  })
})
