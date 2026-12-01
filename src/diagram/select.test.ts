import { describe, expect, it } from 'vitest'
import { diffSchemas } from '../diff/diff.ts'
import { DIALECT } from '../schema/const.ts'
import { loadSchema } from '../schema/load.ts'
import { SCOPE } from './const.ts'
import { selectTables } from './select.ts'

const loadSqlite = (...sql: string[]) =>
  loadSchema(
    DIALECT.SQLITE,
    sql.map((text, i) => ({ name: `${String(i).padStart(3, '0')}.sql`, sql: text })),
  )

const BASE = `
  CREATE TABLE a (id INTEGER PRIMARY KEY);
  CREATE TABLE b (id INTEGER PRIMARY KEY, a_id INT REFERENCES a);
  CREATE TABLE c (id INTEGER PRIMARY KEY, b_id INT REFERENCES b);
  CREATE TABLE lone (id INTEGER PRIMARY KEY);`

describe('selectTables', () => {
  it('keeps changed tables and their direct foreign key neighbours in the related scope', async () => {
    const before = await loadSqlite(BASE)
    const after = await loadSqlite(BASE, 'ALTER TABLE b ADD COLUMN x INT;')
    const selected = selectTables(before, after, diffSchemas(before, after), SCOPE.RELATED)

    // "lone" has no foreign key to the changed table, and a table two steps away is not related.
    expect([...selected]).toEqual(['a', 'b', 'c'])
  })

  it('keeps neighbours through a foreign key that was removed', async () => {
    const before = await loadSqlite(BASE)
    const after = await loadSqlite(BASE.replace('a_id INT REFERENCES a', 'a_id INT'))
    const selected = selectTables(before, after, diffSchemas(before, after), SCOPE.RELATED)

    // The old line is drawn in red, so the table it pointed at has to be drawn too.
    expect(selected.has('a')).toBe(true)
    expect(selected.has('lone')).toBe(false)
  })

  it('keeps every table in the all scope', async () => {
    const before = await loadSqlite(BASE)
    const after = await loadSqlite(BASE, 'ALTER TABLE lone ADD COLUMN x INT;')

    expect(selectTables(before, after, diffSchemas(before, after), SCOPE.ALL).size).toBe(4)
  })

  it('returns the names in a stable order whatever order the tables were created in', async () => {
    const before = await loadSqlite('CREATE TABLE z (id INTEGER PRIMARY KEY);')
    const after = await loadSqlite(
      'CREATE TABLE z (id INTEGER PRIMARY KEY);',
      'CREATE TABLE m (id INTEGER PRIMARY KEY);',
      'CREATE TABLE a (id INTEGER PRIMARY KEY);',
    )

    expect([...selectTables(before, after, diffSchemas(before, after), SCOPE.ALL)]).toEqual([
      'a',
      'm',
      'z',
    ])
  })
})
