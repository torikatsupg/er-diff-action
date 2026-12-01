import { describe, expect, it } from 'vitest'
import { findChecks, splitStatements } from './sql.ts'

describe('splitStatements', () => {
  it('skips comments, strings and dollar-quoted bodies', () => {
    expect(
      splitStatements(`-- ALTER TABLE a RENAME TO b;
        CREATE TABLE "x;y" (a TEXT DEFAULT ';'); /* ; */ ALTER TABLE t RENAME TO u;
        CREATE FUNCTION f() RETURNS int AS $body$ BEGIN ALTER TABLE q RENAME TO r; END $body$ LANGUAGE plpgsql`),
    ).toEqual([
      `CREATE TABLE "x;y" (a TEXT DEFAULT ';')`,
      'ALTER TABLE t RENAME TO u',
      'CREATE FUNCTION f() RETURNS int AS   LANGUAGE plpgsql',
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
