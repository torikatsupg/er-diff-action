import { describe, expect, it } from 'vitest'
import { DIALECT } from '../schema/const.ts'
import type { Dialect } from '../schema/type.ts'
import { compareMigrations } from './compare.ts'
import { COMPARISON, STATUS } from './const.ts'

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
})
