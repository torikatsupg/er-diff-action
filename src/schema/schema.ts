import { ACTION } from './const.ts'
import { compareNames, isSameSet, nameKey, useDialect } from './name.ts'
import type { Action, Dialect, Index, OtherObject, RawTable, Schema, Table } from './type.ts'

/**
 * Builds a schema from the tables a dialect read: sorts everything so the result
 * does not depend on the order the database returned it in, and derives the
 * unique column sets.
 */
export const buildSchema = (
  dialect: Dialect,
  tables: readonly RawTable[],
  others: readonly OtherObject[],
): Schema => {
  useDialect(dialect)
  const sorted = [...tables].sort((a, b) => compareNames(a.name, b.name))
  const entries = sorted.map((t): [string, Table] => {
    const indexes = [...t.indexes].sort((a, b) =>
      compareNames(sortKeyOfIndex(a), sortKeyOfIndex(b)),
    )
    const foreignKeys = [...t.foreignKeys].sort((a, b) =>
      compareNames(
        nameKey(`${a.columns.join(',')}|${a.refTable}`),
        nameKey(`${b.columns.join(',')}|${b.refTable}`),
      ),
    )
    return [t.name, { ...t, foreignKeys, indexes, uniques: listUniqueColumnSets(t, indexes) }]
  })
  const sortedOthers = [...others].sort((a, b) =>
    compareNames(`${a.kind}|${a.table ?? ''}|${a.name}`, `${b.kind}|${b.table ?? ''}|${b.name}`),
  )
  return { dialect, tables: new Map(entries), others: sortedOthers }
}

export const createEmptySchema = (dialect: Dialect): Schema => ({
  dialect,
  tables: new Map(),
  others: [],
})

/** The type as the database reports it, trimmed; another spelling is a change. */
export const normalizeType = (type: unknown) => String(type ?? '').trim()

export const normalizeAction = (value: unknown): Action => {
  const upper = String(value ?? '')
    .trim()
    .toUpperCase()
  return Object.values(ACTION).find((action) => action === upper) ?? ACTION.NO_ACTION
}

const sortKeyOfIndex = (idx: Index) =>
  `${idx.unique ? 0 : 1}|${idx.columns ? nameKey(idx.columns.join(',')) : `~${idx.definition}`}`

/** The primary key and non-partial unique indexes or constraints, used to derive cardinality. */
const listUniqueColumnSets = (table: RawTable, indexes: readonly Index[]) => {
  const pk = table.columns
    .filter((c) => c.pk > 0)
    .sort((a, b) => a.pk - b.pk)
    .map((c) => c.name)
  const candidates = [
    ...(pk.length > 0 ? [pk] : []),
    ...indexes.flatMap((idx) => (idx.unique && !idx.partial && idx.columns ? [idx.columns] : [])),
  ]
  return candidates.filter((set, i) => candidates.findIndex((other) => isSameSet(other, set)) === i)
}
