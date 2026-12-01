import { describe, expect, it } from 'vitest'
import { DIALECT } from './const.ts'
import { loadSchema } from './load.ts'
import { filterEffectiveRenames, findRenames } from './renames.ts'
import type { Dialect } from './type.ts'

const loadFrom = (dialect: Dialect, sqls: string[]) =>
  loadSchema(
    dialect,
    sqls.map((sql, i) => ({ name: `${String(i).padStart(3, '0')}.sql`, sql })),
  )

describe('findRenames', () => {
  it('reads identifiers as the database does', () => {
    const readRename = (from: string, dialect: Dialect) =>
      findRenames([{ name: 'a.sql', sql: `ALTER TABLE ${from} RENAME TO zzz;` }], dialect)[0]?.from

    expect(readRename('Staff', DIALECT.SQLITE)).toBe('Staff')
    expect(readRename('Staff', DIALECT.POSTGRES)).toBe('staff')
    expect(readRename('"Staff"', DIALECT.POSTGRES)).toBe('Staff')
    expect(readRename('[my table]', DIALECT.SQLITE)).toBe('my table')
    expect(readRename('`a``b`', DIALECT.SQLITE)).toBe('a`b')
    expect(readRename('public.staff', DIALECT.POSTGRES)).toBe('staff')
    expect(readRename('app.staff', DIALECT.POSTGRES)).toBe('app.staff')
  })

  it('finds renames in order and joins chains', () => {
    const files = [
      {
        name: '1.sql',
        sql: 'ALTER TABLE staff RENAME TO people; alter  table  IF EXISTS ONLY "Old" rename to "New";',
      },
      {
        name: '2.sql',
        sql: 'ALTER TABLE people RENAME TO employees; ALTER TABLE t RENAME COLUMN a TO b; ALTER TABLE x RENAME TO x;',
      },
    ]

    expect(findRenames(files, DIALECT.POSTGRES)).toEqual([
      { from: 'staff', to: 'employees' },
      { from: 'Old', to: 'New' },
    ])
  })

  it('keeps the schema of the old name in PostgreSQL', () => {
    const files = [{ name: 'a.sql', sql: 'ALTER TABLE app.staff RENAME TO employees;' }]

    expect(findRenames(files, DIALECT.POSTGRES)).toEqual([
      { from: 'app.staff', to: 'app.employees' },
    ])
  })

  it('ignores a rename that sits in a comment or a function body', () => {
    const files = [
      {
        name: 'a.sql',
        sql: `-- ALTER TABLE a RENAME TO b;
          CREATE FUNCTION f() RETURNS int AS $$ BEGIN ALTER TABLE q RENAME TO r; END $$ LANGUAGE plpgsql;`,
      },
    ]

    expect(findRenames(files, DIALECT.POSTGRES)).toEqual([])
  })

  it('postgres: finds a rename after a string with a square bracket', () => {
    const files = [
      {
        name: 'a.sql',
        sql: "CREATE TABLE t (tags text[] DEFAULT ARRAY['a]']); ALTER TABLE t RENAME TO u;",
      },
    ]

    expect(findRenames(files, DIALECT.POSTGRES)).toEqual([{ from: 't', to: 'u' }])
  })
})

describe('filterEffectiveRenames', () => {
  it('keeps only renames that explain the schemas; a rebuilt table is not a rename', async () => {
    const base =
      'CREATE TABLE books (id INTEGER PRIMARY KEY, title TEXT); CREATE TABLE staff (id INT);'
    const sql = `
      CREATE TABLE books_new (id INTEGER PRIMARY KEY, title TEXT NOT NULL);
      INSERT INTO books_new SELECT id, title FROM books;
      DROP TABLE books;
      ALTER TABLE books_new RENAME TO books;
      ALTER TABLE staff RENAME TO employees;`
    const before = await loadFrom(DIALECT.SQLITE, [base])
    const after = await loadFrom(DIALECT.SQLITE, [base, sql])
    const renames = findRenames([{ name: '2.sql', sql }], DIALECT.SQLITE)

    expect(filterEffectiveRenames(renames, before, after)).toEqual([
      { from: 'staff', to: 'employees' },
    ])
  })

  it('works for postgres schemas', async () => {
    const base = 'CREATE TABLE staff (id int PRIMARY KEY);'
    const sql = 'ALTER TABLE staff RENAME TO employees;'
    const before = await loadFrom(DIALECT.POSTGRES, [base])
    const after = await loadFrom(DIALECT.POSTGRES, [base, sql])
    const renames = findRenames([{ name: '2.sql', sql }], DIALECT.POSTGRES)

    expect(filterEffectiveRenames(renames, before, after)).toEqual([
      { from: 'staff', to: 'employees' },
    ])
  })
})
