import { describe, expect, it } from 'vitest'
import { findChecks, isLastNameQuoted } from './sql.ts'

describe('findChecks', () => {
  it('finds CHECK expressions outside strings and comments', () => {
    expect(
      findChecks(
        `CREATE TABLE t (a CHECK(a>0), b TEXT DEFAULT 'CHECK (x)' /* CHECK (y) */, CHECK ( (a) < "check" ))`,
      ),
    ).toEqual(['a>0', '(a) < "check"'])
  })
})

describe('isLastNameQuoted', () => {
  it('reads the last name, past spaces, comments and the semicolon', () => {
    expect(isLastNameQuoted('ALTER TABLE "t" RENAME a TO b /* "c" */ ;')).toBe(false)
    expect(isLastNameQuoted('ALTER TABLE t RENAME a TO `b` -- c\n;')).toBe(true)
    expect(isLastNameQuoted('ALTER TABLE t RENAME a TO [b];')).toBe(true)
    expect(isLastNameQuoted("ALTER TABLE t RENAME a TO 'b';")).toBe(true)
    expect(isLastNameQuoted('ALTER TABLE t RENAME a TO "it\'s"')).toBe(true)
  })
})
