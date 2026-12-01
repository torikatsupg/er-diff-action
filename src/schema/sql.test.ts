import { describe, expect, it } from 'vitest'
import { findChecks } from './sql.ts'

describe('findChecks', () => {
  it('finds CHECK expressions outside strings and comments', () => {
    expect(
      findChecks(
        `CREATE TABLE t (a CHECK(a>0), b TEXT DEFAULT 'CHECK (x)' /* CHECK (y) */, CHECK ( (a) < "check" ))`,
      ),
    ).toEqual(['a>0', '(a) < "check"'])
  })
})
