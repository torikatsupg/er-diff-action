import { describe, expect, it } from 'vitest'
import { DIALECT, PG_PLAIN_IDENTIFIER, SQLITE_PLAIN_IDENTIFIER } from './const.ts'
import { createNameRules } from './name.ts'
import { findChecks, renameColumnInSql } from './sql.ts'

describe('findChecks', () => {
  it('finds CHECK expressions outside strings and comments', () => {
    expect(
      findChecks(
        `CREATE TABLE t (a CHECK(a>0), b TEXT DEFAULT 'CHECK (x)' /* CHECK (y) */, CHECK ( (a) < "check" ))`,
      ),
    ).toEqual(['a>0', '(a) < "check"'])
  })
})

describe('renameColumnInSql', () => {
  it('renames the column, not a function, type, collation, field or string of the same name', () => {
    const postgres = createNameRules(DIALECT.POSTGRES)
    const rename = { from: 'text', to: 'Body' }

    expect(
      renameColumnInSql(
        `(text, "text" DESC, text(1), (text)::text, (x).text, text COLLATE text, 'text', 1e5) WHERE (Text > 1)`,
        rename,
        postgres,
        PG_PLAIN_IDENTIFIER,
      ),
    ).toBe(
      `("Body", "Body" DESC, text(1), ("Body")::text, (x).text, "Body" COLLATE text, 'text', 1e5) WHERE (Text > 1)`,
    )
  })

  it('sqlite: matches names in any case and quoting, and quotes only names that need it', () => {
    const sqlite = createNameRules(DIALECT.SQLITE)

    expect(
      renameColumnInSql(
        '(A, "a", [a], `a`, é_a, b)',
        { from: 'a', to: 'new' },
        sqlite,
        SQLITE_PLAIN_IDENTIFIER,
      ),
    ).toBe('(new, new, new, new, é_a, b)')
    expect(
      renameColumnInSql('(a)', { from: 'a', to: 'my "col"' }, sqlite, SQLITE_PLAIN_IDENTIFIER),
    ).toBe('("my ""col""")')
  })
})
