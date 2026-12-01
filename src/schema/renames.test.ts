import { describe, expect, it } from 'vitest'
import { DIALECT } from './const.ts'
import { loadMigrations, loadSchema } from './load.ts'
import { findPostgresRenames } from './postgres.ts'
import { filterEffectiveRenames, joinRenames } from './renames.ts'
import type { Dialect, MigrationFile } from './type.ts'

const loadFrom = (dialect: Dialect, sqls: string[]) =>
  loadSchema(
    dialect,
    sqls.map((sql, i) => ({ name: `${String(i).padStart(3, '0')}.sql`, sql })),
  )

/** PostgreSQL finds renames by parsing alone, so its examples need not load. */
const findRenames = async (
  files: readonly MigrationFile[],
  touched: ReadonlySet<string>,
  dialect: Dialect,
) =>
  dialect === DIALECT.SQLITE
    ? (await loadMigrations(dialect, files, touched)).renames
    : joinRenames(await findPostgresRenames(files, touched), dialect)

const findIn = (dialect: Dialect, ...sqls: string[]) => {
  const files = sqls.map((sql, i) => ({ name: `${i}.sql`, sql }))

  return findRenames(files, new Set(files.map((file) => file.name)), dialect)
}

describe('renames found in migrations', () => {
  it('reads identifiers as the database does', async () => {
    const readRename = async (dialect: Dialect, create: string, from: string) =>
      (await findIn(dialect, `${create}; ALTER TABLE ${from} RENAME TO zzz;`)).tables[0]?.from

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

    expect(await findIn(DIALECT.POSTGRES, ...files)).toEqual({
      tables: [
        { from: 'staff', to: 'employees' },
        { from: 'Old', to: 'New' },
      ],
      columns: [{ table: 't', from: 'a', to: 'b', isQuoted: false }],
    })
  })

  it('sqlite: finds renames in order and joins chains', async () => {
    const renames = await findIn(
      DIALECT.SQLITE,
      'CREATE TABLE staff (a INT); CREATE TABLE t (a INT); ALTER TABLE staff RENAME TO people;',
      'ALTER TABLE people RENAME TO employees; ALTER TABLE t RENAME COLUMN a TO b;',
    )

    expect(renames).toEqual({
      tables: [{ from: 'staff', to: 'employees' }],
      columns: [{ table: 't', from: 'a', to: 'b', isQuoted: false }],
    })
  })

  it('joins column renames across a rename of their table, naming the table as it was first', async () => {
    const sql = `CREATE TABLE t (a INT, x INT);
      ALTER TABLE t RENAME COLUMN a TO b;
      ALTER TABLE t RENAME TO u;
      ALTER TABLE u RENAME b TO c;
      ALTER TABLE u RENAME COLUMN x TO y;
      ALTER TABLE u RENAME COLUMN y TO x;`
    const expected = {
      tables: [{ from: 't', to: 'u' }],
      columns: [{ table: 't', from: 'a', to: 'c', isQuoted: false }],
    }

    expect(await findIn(DIALECT.SQLITE, sql)).toEqual(expected)
    expect(await findIn(DIALECT.POSTGRES, sql)).toEqual(expected)
  })

  it('reads column names as the database does', async () => {
    const sqlite = await findIn(
      DIALECT.SQLITE,
      'CREATE TABLE t ([Old Name] INT); ALTER TABLE T RENAME COLUMN "old name" TO `New``s`;',
    )
    const postgres = await findIn(
      DIALECT.POSTGRES,
      'ALTER TABLE IF EXISTS ONLY app.t RENAME COLUMN "Old" TO New; ALTER TABLE t RENAME COLUMN Old TO "New";',
    )

    expect(sqlite.columns).toEqual([{ table: 't', from: 'Old Name', to: 'New`s', isQuoted: true }])
    expect(postgres.columns).toEqual([
      { table: 'app.t', from: 'Old', to: 'new', isQuoted: false },
      { table: 't', from: 'old', to: 'New', isQuoted: false },
    ])
  })

  it('finds no column rename in statements that only add, drop or change columns, or rename other things', async () => {
    const sqlite = `CREATE TABLE t (a INT, b INT); CREATE VIEW v AS SELECT a FROM t;
      ALTER TABLE t ADD COLUMN c INT; ALTER TABLE t DROP COLUMN b;
      CREATE TABLE renamed (a INT); DROP TABLE renamed;`
    const postgres = `ALTER VIEW v RENAME COLUMN a TO b; ALTER MATERIALIZED VIEW m RENAME COLUMN a TO b;
      ALTER TABLE t RENAME CONSTRAINT a TO b; ALTER INDEX i RENAME TO j;`

    expect(await findIn(DIALECT.SQLITE, sqlite)).toEqual({ tables: [], columns: [] })
    expect(await findIn(DIALECT.POSTGRES, postgres)).toEqual({ tables: [], columns: [] })
  })

  it('only searches the migrations the pull request touches', async () => {
    const files = [
      { name: 'base.sql', sql: 'CREATE TABLE a (id INT); ALTER TABLE a RENAME TO b;' },
      { name: 'pr.sql', sql: 'ALTER TABLE b RENAME TO c;' },
    ]
    const touched = new Set(['pr.sql'])

    const expected = { tables: [{ from: 'b', to: 'c' }], columns: [] }

    expect(await findRenames(files, touched, DIALECT.SQLITE)).toEqual(expected)
    expect(await findRenames(files, touched, DIALECT.POSTGRES)).toEqual(expected)
  })

  // A rolled back transaction can drop a table and create another, or drop a
  // column and add another in its place, all in one statement that renames nothing.
  const ROLLED_BACK = `CREATE TABLE a (k INT, x INT);
    BEGIN; DROP TABLE a; CREATE TABLE b (k INT); ROLLBACK;
    BEGIN; ALTER TABLE a DROP COLUMN x; ALTER TABLE a ADD COLUMN y INT; ROLLBACK;`

  it('sqlite: finds no rename in a touched migration that never spells RENAME', async () => {
    expect(await findIn(DIALECT.SQLITE, ROLLED_BACK)).toEqual({ tables: [], columns: [] })
  })

  it('sqlite: finds renames only in the statements that spell RENAME', async () => {
    const renames = await findIn(
      DIALECT.SQLITE,
      `${ROLLED_BACK} ALTER TABLE a RENAME COLUMN x TO z; ALTER TABLE a RENAME TO c;`,
    )

    expect(renames).toEqual({
      tables: [{ from: 'a', to: 'c' }],
      columns: [{ table: 'a', from: 'x', to: 'z', isQuoted: false }],
    })
  })

  it('keeps the schema of the old name in PostgreSQL', async () => {
    expect(
      (await findIn(DIALECT.POSTGRES, 'ALTER TABLE app.staff RENAME TO employees;')).tables,
    ).toEqual([{ from: 'app.staff', to: 'app.employees' }])
  })

  it('ignores a rename that sits in a comment, a string or a function body', async () => {
    const postgres = `-- ALTER TABLE a RENAME TO b;
      CREATE FUNCTION f() RETURNS int AS $$ BEGIN ALTER TABLE q RENAME TO r; ALTER TABLE q RENAME id TO pk; END $$ LANGUAGE plpgsql;
      SELECT 'ALTER TABLE c RENAME TO d;';`
    const sqlite = `-- ALTER TABLE a RENAME TO b;
      CREATE TABLE q (id INT); CREATE TABLE log (msg TEXT);
      CREATE TRIGGER tr AFTER INSERT ON q BEGIN INSERT INTO log VALUES ('ALTER TABLE q RENAME COLUMN id TO pk;'); END;`

    expect(await findIn(DIALECT.POSTGRES, postgres)).toEqual({ tables: [], columns: [] })
    expect(await findIn(DIALECT.SQLITE, sqlite)).toEqual({ tables: [], columns: [] })
  })

  it('postgres: finds a rename after a string with a square bracket or a multibyte character', async () => {
    const sql =
      "CREATE TABLE t (tags text[] DEFAULT ARRAY['a]', '日本']); ALTER TABLE t RENAME TO u;"

    expect((await findIn(DIALECT.POSTGRES, sql)).tables).toEqual([{ from: 't', to: 'u' }])
  })

  it('postgres: finds no rename in a migration that does not parse', async () => {
    expect(
      await findIn(
        DIALECT.POSTGRES,
        'ALTER TABLE a RENAME TO b; ALTER TABLE a RENAME x TO y; CREATE TABLE (',
      ),
    ).toEqual({ tables: [], columns: [] })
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

    expect(filterEffectiveRenames(renames, before, after)).toEqual({
      tables: [{ from: 'staff', to: 'employees' }],
      columns: [],
    })
  })

  it('sqlite: a column renamed in the copy of a rebuilt table is not a rename', async () => {
    const base = 'CREATE TABLE books (id INTEGER PRIMARY KEY, title TEXT);'
    const sql = `
      CREATE TABLE books_new (id INTEGER PRIMARY KEY, title TEXT NOT NULL);
      INSERT INTO books_new SELECT id, title FROM books;
      ALTER TABLE books_new RENAME COLUMN title TO name;
      DROP TABLE books;
      ALTER TABLE books_new RENAME TO books;`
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

    expect(renames.columns).toEqual([
      { table: 'books_new', from: 'title', to: 'name', isQuoted: false },
    ])
    expect(filterEffectiveRenames(renames, before, after)).toEqual({ tables: [], columns: [] })
  })

  it('keeps a column rename that the schemas explain, in the names of the base', async () => {
    const base = 'CREATE TABLE staff (id int PRIMARY KEY, name text, mail text);'
    const sql = `ALTER TABLE staff RENAME COLUMN name TO full_name;
      ALTER TABLE staff RENAME TO employees;
      ALTER TABLE employees RENAME COLUMN mail TO email;
      ALTER TABLE employees ADD COLUMN mail text;`
    const before = await loadFrom(DIALECT.POSTGRES, [base])
    const after = await loadFrom(DIALECT.POSTGRES, [base, sql])
    const renames = await findRenames(
      [{ name: '2.sql', sql }],
      new Set(['2.sql']),
      DIALECT.POSTGRES,
    )

    // mail is back under its old name, so its rename does not explain the schemas.
    expect(filterEffectiveRenames(renames, before, after)).toEqual({
      tables: [{ from: 'staff', to: 'employees' }],
      columns: [{ table: 'staff', from: 'name', to: 'full_name', isQuoted: false }],
    })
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

    expect(filterEffectiveRenames(renames, before, after)).toEqual({
      tables: [{ from: 'staff', to: 'employees' }],
      columns: [],
    })
  })
})
