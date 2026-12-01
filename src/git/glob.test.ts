import { describe, expect, it } from 'vitest'
import { globToRegExp } from './glob.ts'

const matches = (pattern: string, path: string) => globToRegExp(pattern).test(path)

describe('globToRegExp', () => {
  it('keeps * inside one directory and lets ** cross directories', () => {
    expect(matches('db/migrations/*.sql', 'db/migrations/001_a.sql')).toBe(true)
    expect(matches('db/migrations/*.sql', 'db/migrations/sub/001_a.sql')).toBe(false)
    expect(matches('db/**/*.sql', 'db/migrations/sub/001_a.sql')).toBe(true)
  })

  it('lets **/ match no directory at all', () => {
    expect(matches('db/**/*.sql', 'db/001_a.sql')).toBe(true)
  })

  it('ignores a leading ./ and /', () => {
    expect(matches('./db/V?__*.sql', 'db/V1__init.sql')).toBe(true)
    expect(matches('/db/a.sql', 'db/a.sql')).toBe(true)
  })

  it('reads {a,b} as alternatives', () => {
    expect(matches('db/*.{sql,SQL}', 'db/a.SQL')).toBe(true)
    expect(matches('db/*.{sql,SQL}', 'db/a.txt')).toBe(false)
  })

  it('reads [...] as a character class and [!...] as its negation', () => {
    expect(matches('db/[0-9]*.sql', 'db/1.sql')).toBe(true)
    expect(matches('db/[0-9]*.sql', 'db/a.sql')).toBe(false)
    expect(matches('db/[!0-9]*.sql', 'db/a.sql')).toBe(true)
  })

  it('treats regular expression characters as literals', () => {
    expect(matches('db/a.sql', 'db/aXsql')).toBe(false)
    expect(matches('db/a+b.sql', 'db/a+b.sql')).toBe(true)
  })

  it('treats a [ without ] as a literal', () => {
    expect(matches('db/[a.sql', 'db/[a.sql')).toBe(true)
  })

  it('rejects an unclosed {, which would silently match nothing useful', () => {
    expect(() => globToRegExp('db/{a,b.sql')).toThrow(/Unbalanced/)
  })
})
