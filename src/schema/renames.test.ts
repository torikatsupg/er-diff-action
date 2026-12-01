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

const findIn = (dialect: Dialect, ...sqls: string[]) => {
  const files = sqls.map((sql, i) => ({ name: `${i}.sql`, sql }))

  return findRenames(files, new Set(files.map((file) => file.name)), dialect)
}

describe('findRenames', () => {
  it('reads identifiers as the database does', async () => {
    const readRename = async (dialect: Dialect, create: string, from: string) =>
      (await findIn(dialect, `${create}; ALTER TABLE ${from} RENAME TO zzz;`))[0]?.from

    expect(await readRename(DIALECT.SQLITE, 'CREATE TABLE Staff (id INT)', 'staff')).toBe('Staff')
    expect(await readRename(DIALECT.SQLITE, 'CREATE TABLE [my table] (id INT)', '"my table"')).toBe(
      'my table',
    )
    expect(await readRename(DIALECT.SQLITE, 'CREATE TABLE `a``b` (id INT)', '`a``b`')).toBe('a`b')
    expect(await readRename(DIALECT.SQLITE, 'CREATE TABLE t (id INT)', 'main.t')).toBe('t')
    expect(await readRename(DIALECT.POSTGRES, '', 'Staff')).toBe('staff')
    expect(await readRename(DIALECT.POSTGRES, '', '"Staff"')).toBe('Staff')
    expect(await readRename(DIALECT.POSTGRES, '', 'public.staff')).toBe('staff')
    expect(await readRename(DIALECT.POSTGRES, '', 'app.staff')).toBe('app.staff')
  })

  it('finds renames in order and joins chains', async () => {
    const files = [
      'ALTER TABLE staff RENAME TO people; alter  table  IF EXISTS ONLY "Old" rename to "New";',
      'ALTER TABLE people RENAME TO employees; ALTER TABLE t RENAME COLUMN a TO b; ALTER TABLE x RENAME TO x;',
    ]

    expect(await findIn(DIALECT.POSTGRES, ...files)).toEqual([
      { from: 'staff', to: 'employees' },
      { from: 'Old', to: 'New' },
    ])
  })

  it('sqlite: finds renames in order, joins chains and skips column renames', async () => {
    const renames = await findIn(
      DIALECT.SQLITE,
      'CREATE TABLE staff (a INT); CREATE TABLE t (a INT); ALTER TABLE staff RENAME TO people;',
      'ALTER TABLE people RENAME TO employees; ALTER TABLE t RENAME COLUMN a TO b;',
    )

    expect(renames).toEqual([{ from: 'staff', to: 'employees' }])
  })

  it('only searches the migrations the pull request touches', async () => {
    const files = [
      { name: 'base.sql', sql: 'CREATE TABLE a (id INT); ALTER TABLE a RENAME TO b;' },
      { name: 'pr.sql', sql: 'ALTER TABLE b RENAME TO c;' },
    ]
    const touched = new Set(['pr.sql'])

    expect(await findRenames(files, touched, DIALECT.SQLITE)).toEqual([{ from: 'b', to: 'c' }])
    expect(await findRenames(files, touched, DIALECT.POSTGRES)).toEqual([{ from: 'b', to: 'c' }])
  })

  it('keeps the schema of the old name in PostgreSQL', async () => {
    expect(await findIn(DIALECT.POSTGRES, 'ALTER TABLE app.staff RENAME TO employees;')).toEqual([
      { from: 'app.staff', to: 'app.employees' },
    ])
  })

  it('ignores a rename that sits in a comment, a string or a function body', async () => {
    const postgres = `-- ALTER TABLE a RENAME TO b;
      CREATE FUNCTION f() RETURNS int AS $$ BEGIN ALTER TABLE q RENAME TO r; END $$ LANGUAGE plpgsql;
      SELECT 'ALTER TABLE c RENAME TO d;';`
    const sqlite = `-- ALTER TABLE a RENAME TO b;
      CREATE TABLE q (id INT); CREATE TABLE log (msg TEXT);
      CREATE TRIGGER tr AFTER INSERT ON q BEGIN INSERT INTO log VALUES ('ALTER TABLE q RENAME TO r;'); END;`

    expect(await findIn(DIALECT.POSTGRES, postgres)).toEqual([])
    expect(await findIn(DIALECT.SQLITE, sqlite)).toEqual([])
  })

  it('postgres: finds a rename after a string with a square bracket or a multibyte character', async () => {
    const sql =
      "CREATE TABLE t (tags text[] DEFAULT ARRAY['a]', '日本']); ALTER TABLE t RENAME TO u;"

    expect(await findIn(DIALECT.POSTGRES, sql)).toEqual([{ from: 't', to: 'u' }])
  })

  it('postgres: finds no rename in a migration that does not parse', async () => {
    expect(await findIn(DIALECT.POSTGRES, 'ALTER TABLE a RENAME TO b; CREATE TABLE (')).toEqual([])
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
    const renames = await findRenames(
      [
        { name: '1.sql', sql: base },
        { name: '2.sql', sql },
      ],
      new Set(['2.sql']),
      DIALECT.SQLITE,
    )

    expect(filterEffectiveRenames(renames, before, after)).toEqual([
      { from: 'staff', to: 'employees' },
    ])
  })

  it('works for postgres schemas', async () => {
    const base = 'CREATE TABLE staff (id int PRIMARY KEY);'
    const sql = 'ALTER TABLE staff RENAME TO employees;'
    const before = await loadFrom(DIALECT.POSTGRES, [base])
    const after = await loadFrom(DIALECT.POSTGRES, [base, sql])
    const renames = await findRenames(
      [{ name: '2.sql', sql }],
      new Set(['2.sql']),
      DIALECT.POSTGRES,
    )

    expect(filterEffectiveRenames(renames, before, after)).toEqual([
      { from: 'staff', to: 'employees' },
    ])
  })
})
