import { describe, expect, it } from 'vitest'
import { DIALECT } from './const.ts'
import { findChecks, isLastNameQuoted, unquoteNames } from './sql.ts'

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

describe('unquoteNames', () => {
  it('takes the quotes off plain names, as each dialect quotes them', () => {
    expect(unquoteNames('`a`, "b", [c] DESC, "t"."d"', DIALECT.SQLITE)).toBe('a, b, c DESC, t.d')
    // PostgreSQL quotes mixed case; the diagram writes the name as it is.
    expect(unquoteNames('"storeId", lower(("Name")::text)', DIALECT.POSTGRES)).toBe(
      'storeId, lower((Name)::text)',
    )
    expect(unquoteNames('"名前"', DIALECT.SQLITE)).toBe('名前')
  })

  it('keeps the quotes of a name that would read otherwise without them', () => {
    const kept = '"first name", "a,b", "f(x)", "a.b", "it""s", [a"b], "", "1st", "a-b"'

    expect(unquoteNames(kept, DIALECT.SQLITE)).toBe(kept)
    // Bare, these are values or operators.
    expect(unquoteNames('"user", "NULL", "true", "desc", "and"', DIALECT.POSTGRES)).toBe(
      '"user", "NULL", "true", "desc", "and"',
    )
    // Bare, the name would run into the word or quote next to it.
    expect(unquoteNames('"a"COLLATE NOCASE, "b""c", "d"[e]', DIALECT.SQLITE)).toBe(
      '"a"COLLATE NOCASE, "b""c", "d"[e]',
    )
    expect(unquoteNames('U&"x"', DIALECT.POSTGRES)).toBe('U&"x"')
  })

  it('leaves string literals, comments and unclosed quotes as written', () => {
    expect(unquoteNames(`'"a"' || "b" /* "c" */ || 'it''s "d"'`, DIALECT.SQLITE)).toBe(
      `'"a"' || b /* "c" */ || 'it''s "d"'`,
    )
    expect(unquoteNames('a -- "b"', DIALECT.SQLITE)).toBe('a -- "b"')
    expect(unquoteNames('"a', DIALECT.SQLITE)).toBe('"a')
  })

  it('reads [ ] as a quote only in SQLite', () => {
    expect(unquoteNames('[a] "b"', DIALECT.SQLITE)).toBe('a b')
    expect(unquoteNames('[a] "b"', DIALECT.POSTGRES)).toBe('[a] b')
  })
})
