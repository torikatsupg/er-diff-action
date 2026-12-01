import { describe, expect, it } from 'vitest'
import { DIALECT } from './const.ts'
import { findChecks, splitStatements } from './sql.ts'
import type { Dialect } from './type.ts'

const listTexts = (sql: string, dialect: Dialect) =>
  splitStatements(sql, dialect).map((statement) => statement.text)

describe('splitStatements', () => {
  it('skips comments, strings and dollar-quoted bodies', () => {
    expect(
      listTexts(
        `-- ALTER TABLE a RENAME TO b;
        CREATE TABLE "x;y" (a TEXT DEFAULT ';'); /* ; */ ALTER TABLE t RENAME TO u;
        CREATE FUNCTION f() RETURNS int AS $body$ BEGIN ALTER TABLE q RENAME TO r; END $body$ LANGUAGE plpgsql`,
        DIALECT.POSTGRES,
      ),
    ).toEqual([
      `CREATE TABLE "x;y" (a TEXT DEFAULT ';')`,
      'ALTER TABLE t RENAME TO u',
      'CREATE FUNCTION f() RETURNS int AS   LANGUAGE plpgsql',
    ])
  })

  it('quotes identifiers with square brackets only in sqlite', () => {
    expect(
      listTexts("SELECT ARRAY['a]', ';']; ALTER TABLE t RENAME TO u", DIALECT.POSTGRES),
    ).toEqual(["SELECT ARRAY['a]', ';']", 'ALTER TABLE t RENAME TO u'])
    expect(listTexts('SELECT [b;c] FROM t; ALTER TABLE t RENAME TO u', DIALECT.SQLITE)).toEqual([
      'SELECT [b;c] FROM t',
      'ALTER TABLE t RENAME TO u',
    ])
  })

  it('tells where each statement sits in the text', () => {
    const sql = 'CREATE TABLE a (x int); -- note\n VACUUM a'

    expect(splitStatements(sql, DIALECT.POSTGRES)).toEqual([
      {
        text: 'CREATE TABLE a (x int)',
        start: 0,
        end: 22,
      },
      {
        text: 'VACUUM a',
        start: 23,
        end: sql.length,
      },
    ])
  })
})

describe('findChecks', () => {
  it('finds CHECK expressions outside strings and comments', () => {
    expect(
      findChecks(
        `CREATE TABLE t (a CHECK(a>0), b TEXT DEFAULT 'CHECK (x)' /* CHECK (y) */, CHECK ( (a) < "check" ))`,
      ),
    ).toEqual(['a>0', '(a) < "check"'])
  })
})
