import { DIALECT } from './const.ts'
import { unquoteNames } from './sql.ts'
import type { Dialect, NameRules, Table } from './type.ts'

/**
 * How a dialect compares and shows identifiers. SQLite compares them
 * case-insensitively; PostgreSQL keeps quoted identifiers as written ("Users"
 * and users are different tables).
 */
export const createNameRules = (dialect: Dialect) => {
  const isCaseSensitive = dialect === DIALECT.POSTGRES
  const toKey = (name: string) => (isCaseSensitive ? name : name.toLowerCase())
  const isSame = (a: string, b: string) => toKey(a) === toKey(b)

  return {
    toKey,
    isSame,
    isSameSet: (a: readonly string[], b: readonly string[]) => {
      if (a.length !== b.length) {
        return false
      }
      const keys = new Set(a.map(toKey))

      return b.every((x) => keys.has(toKey(x)))
    },
    findTable: (tables: Map<string, Table>, name: string) =>
      tables.get(name) ?? [...tables.values()].find((t) => isSame(t.name, name)),
    unquote: (sql: string) => unquoteNames(sql, dialect),
  } satisfies NameRules
}

/** Compares by code unit, so the order does not depend on the locale. */
export const compareNames = (a: string, b: string) => {
  if (a < b) {
    return -1
  }
  return a > b ? 1 : 0
}
