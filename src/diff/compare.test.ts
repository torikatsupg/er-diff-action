import { describe, expect, it } from 'vitest'
import { DIALECT } from '../schema/const.ts'
import type { Dialect } from '../schema/type.ts'
import { compareMigrations } from './compare.ts'
import { COMPARISON, SIDE, STATUS } from './const.ts'

const compare = async (dialect: Dialect, base: string, change: string) => {
  const files = [{ name: '001.sql', sql: base }]
  const comparison = await compareMigrations(
    { base: files, head: [...files, { name: '002.sql', sql: change }] },
    dialect,
  )
  if (comparison.kind === COMPARISON.FAILED) {
    throw comparison.error
  }

  return comparison
}

/** The notes of each changed table, by table name. */
const listNotes = (comparison: Awaited<ReturnType<typeof compare>>) =>
  Object.fromEntries([...comparison.diff.tables.values()].map((td) => [td.name, td.notes]))

const BASE = {
  [DIALECT.SQLITE]: `
    CREATE TABLE authors (id INTEGER PRIMARY KEY, name TEXT);
    CREATE TABLE books (id INTEGER PRIMARY KEY, author INTEGER REFERENCES authors (id), title TEXT,
      UNIQUE (author, title));
    CREATE INDEX books_title ON books (lower(title)) WHERE title IS NOT NULL;`,
  [DIALECT.POSTGRES]: `
    CREATE TABLE authors (id int PRIMARY KEY, name text);
    CREATE TABLE books (id int PRIMARY KEY, author int REFERENCES authors (id), title text,
      UNIQUE (author, title));
    CREATE INDEX books_title ON books (lower(title)) WHERE title IS NOT NULL;`,
}

describe('compareMigrations', () => {
  it.each([DIALECT.SQLITE, DIALECT.POSTGRES])(
    '%s: shows a renamed column as one changed column; keys, foreign keys and indexes follow it',
    async (dialect) => {
      // "order" is a keyword, so PostgreSQL quotes it in the index definition.
      const comparison = await compare(
        dialect,
        BASE[dialect],
        `ALTER TABLE books RENAME COLUMN author TO author_id;
       ALTER TABLE authors RENAME COLUMN id TO author_key;
       ALTER TABLE books RENAME COLUMN title TO "order";`,
      )
      const books = comparison.diff.tables.get('books')

      expect(listNotes(comparison)).toEqual({
        authors: ['column author_key: renamed from id'],
        books: ['column author_id: renamed from author', 'column order: renamed from title'],
      })
      expect(books?.columns.get('author_id')).toMatchObject({
        status: STATUS.CHANGED,
        changed: { name: true },
        before: { name: 'author_id', renamedFrom: 'author' },
      })
      expect(comparison.risks.map((r) => r.text)).toEqual([
        'Renames column authors.id to author_key',
        'Renames column books.author to author_id',
        'Renames column books.title to order',
      ])
    },
  )

  it.each([DIALECT.SQLITE, DIALECT.POSTGRES])(
    '%s: lists other changes to a renamed column, also in a renamed table',
    async (dialect) => {
      const change =
        dialect === DIALECT.SQLITE
          ? `ALTER TABLE books RENAME TO volumes; ALTER TABLE volumes RENAME COLUMN title TO name;
           DROP INDEX books_title;`
          : `ALTER TABLE books RENAME TO volumes; ALTER TABLE volumes RENAME COLUMN title TO name;
           ALTER TABLE volumes ALTER COLUMN name SET NOT NULL;`
      const comparison = await compare(dialect, BASE[dialect], change)

      expect(listNotes(comparison).volumes).toEqual(
        dialect === DIALECT.SQLITE
          ? [
              'table renamed from books',
              'column name: renamed from title',
              'partial index (lower(name)) WHERE name IS NOT NULL removed',
            ]
          : ['table renamed from books', 'column name: renamed from title; NULL → NOT NULL'],
      )
    },
  )

  it('sqlite: a table rebuilt with another column name has a removed and an added column', async () => {
    const comparison = await compare(
      DIALECT.SQLITE,
      'CREATE TABLE books (id INTEGER PRIMARY KEY, title TEXT);',
      `CREATE TABLE books_new (id INTEGER PRIMARY KEY, name TEXT);
       INSERT INTO books_new SELECT id, title FROM books;
       DROP TABLE books;
       ALTER TABLE books_new RENAME TO books;`,
    )

    expect(listNotes(comparison)).toEqual({
      books: ['column title removed', 'column name added'],
    })
  })

  it('compares by name when another column takes the old name of a renamed one', async () => {
    const comparison = await compare(
      DIALECT.POSTGRES,
      'CREATE TABLE t (a int, b int);',
      'ALTER TABLE t RENAME COLUMN a TO c; ALTER TABLE t RENAME COLUMN b TO a;',
    )

    expect(listNotes(comparison)).toEqual({
      t: ['column b removed', 'column c added'],
    })
  })

  it('postgres: leaves type names and other indexes as they are when a column takes the name of a word in them', async () => {
    const comparison = await compare(
      DIALECT.POSTGRES,
      `CREATE TABLE ev (time text, created_at timestamptz);
       CREATE INDEX ev_c ON ev (created_at) WHERE created_at > '2020-01-01';`,
      'ALTER TABLE ev RENAME COLUMN time TO label;',
    )

    expect(listNotes(comparison)).toEqual({ ev: ['column label: renamed from time'] })
    expect(comparison.risks.map((r) => r.text)).toEqual(['Renames column ev.time to label'])
  })

  it('postgres: renames a column of a table outside the public schema, with names that need quotes', async () => {
    const comparison = await compare(
      DIALECT.POSTGRES,
      'CREATE SCHEMA app; CREATE TABLE app."Staff" ("Full Name" text UNIQUE);',
      'ALTER TABLE app."Staff" RENAME COLUMN "Full Name" TO "a""b";',
    )

    expect(listNotes(comparison)).toEqual({ 'app.Staff': ['column a"b: renamed from Full Name'] })
  })

  it('sqlite: shows a removed and an added column when SQLite refuses the rename on the base', async () => {
    const comparison = await compare(
      DIALECT.SQLITE,
      'CREATE TABLE t (id INTEGER PRIMARY KEY, a INT); CREATE VIEW v AS SELECT * FROM missing;',
      'DROP VIEW v; ALTER TABLE t RENAME COLUMN a TO b;',
    )

    expect(listNotes(comparison)).toEqual({ t: ['column a removed', 'column b added'] })
  })

  it.each([DIALECT.SQLITE, DIALECT.POSTGRES])(
    '%s: views and CHECK constraints that use a renamed column follow it',
    async (dialect) => {
      const comparison = await compare(
        dialect,
        `CREATE TABLE t (id int PRIMARY KEY, a int CHECK (a > 0), "x y" int CHECK ("x y" > 0));
       CREATE VIEW v AS SELECT a, "x y" FROM t;`,
        'ALTER TABLE t RENAME COLUMN a TO b; ALTER TABLE t RENAME COLUMN "x y" TO "order";',
      )

      expect(listNotes(comparison)).toEqual({
        t: ['column b: renamed from a', 'column order: renamed from x y'],
      })
      expect(comparison.risks.map((r) => r.text)).toEqual([
        'Renames column t.a to b',
        'Renames column t.x y to order',
      ])
    },
  )

  it.each([
    ['backticks', 'ALTER TABLE `p` RENAME COLUMN `a` TO `b`;'],
    ['double quotes', 'ALTER TABLE p RENAME COLUMN a TO "b";'],
    ['single quotes', "ALTER TABLE p RENAME COLUMN a TO 'b';"],
    ['a bare name', 'ALTER TABLE p RENAME a TO b;'],
    ['quotes, then bare', 'ALTER TABLE p RENAME a TO "x"; ALTER TABLE p RENAME x TO b;'],
    ['bare, then quotes', 'ALTER TABLE p RENAME a TO x; ALTER TABLE p RENAME x TO [b];'],
  ])(
    'sqlite: views, triggers and CHECK constraints follow a new name written with %s',
    async (_, change) => {
      const comparison = await compare(
        DIALECT.SQLITE,
        `CREATE TABLE p (id INTEGER PRIMARY KEY, a INT CHECK (a > 0));
       CREATE TABLE log (x INT);
       CREATE VIEW v AS SELECT a FROM p;
       CREATE TRIGGER tr AFTER UPDATE OF a ON p BEGIN INSERT INTO log VALUES (new.a); END;`,
        change,
      )

      expect(listNotes(comparison)).toEqual({ p: ['column b: renamed from a'] })
      expect(comparison.risks.map((r) => r.text)).toEqual(['Renames column p.a to b'])
    },
  )

  it.each([
    [SIDE.BASE, 'CREATE TABLE (', 'CREATE TABLE t ('],
    [SIDE.PULL_REQUEST, 'CREATE TABLE t (id INT);', 'CREATE TABLE ('],
  ])(
    'reports the %s side when it fails, and the base when both fail',
    async (side, base, change) => {
      const files = [{ name: '001.sql', sql: base }]
      const comparison = await compareMigrations(
        { base: files, head: [...files, { name: '002.sql', sql: change }] },
        DIALECT.SQLITE,
      )

      expect(comparison).toMatchObject({ kind: COMPARISON.FAILED, side })
    },
  )
})
