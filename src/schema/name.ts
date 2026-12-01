import { DIALECT } from './const.ts'
import type { Dialect, Table } from './type.ts'

/**
 * Whether names compare exactly. SQLite compares identifiers case-insensitively;
 * PostgreSQL keeps quoted identifiers as written ("Users" and users are different
 * tables). Every entry point that compares names calls useDialect with its schema's
 * dialect.
 */
let isCaseSensitive = false

export const useDialect = (dialect: Dialect) => {
  isCaseSensitive = dialect === DIALECT.POSTGRES
}

/** The form of a name used to compare it and as a map key. */
export const nameKey = (name: string) => (isCaseSensitive ? name : name.toLowerCase())

export const isSameName = (a: string, b: string) => nameKey(a) === nameKey(b)

export const findTable = (tables: Map<string, Table>, name: string) =>
  tables.get(name) ?? [...tables.values()].find((t) => isSameName(t.name, name))

export const isSameSet = (a: readonly string[], b: readonly string[]) => {
  if (a.length !== b.length) {
    return false
  }
  const keys = new Set(a.map(nameKey))
  return b.every((x) => keys.has(nameKey(x)))
}

/** Compares by code unit, so the order does not depend on the locale. */
export const compareNames = (a: string, b: string) => {
  if (a < b) {
    return -1
  }
  return a > b ? 1 : 0
}
