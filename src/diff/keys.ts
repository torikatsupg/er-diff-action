import type { Column, NameRules, Table } from '../schema/type.ts'
import { KEY_KIND, PARTIAL_MARK } from './const.ts'

/**
 * What a column's keys mean, independent of numbering: used to decide whether a
 * column's keys changed. Ordinary indexes are not keys and are left out.
 */
export const buildKeySignature = (table: Table, column: Column, names: NameRules) => {
  const toSet = (columns: readonly string[]) => columns.map(names.toKey).sort().join(',')
  const parts = [
    ...(column.pk > 0 ? [KEY_KIND.PRIMARY_KEY as string] : []),
    ...table.foreignKeys
      .filter((fk) => fk.columns.some((c) => names.isSame(c, column.name)))
      .map((fk) => `${KEY_KIND.FOREIGN_KEY}(${toSet(fk.columns)})`),
    ...table.indexes.flatMap((idx) =>
      idx.unique && idx.columns?.some((c) => names.isSame(c, column.name))
        ? [`${KEY_KIND.UNIQUE}${idx.partial ? PARTIAL_MARK : ''}(${toSet(idx.columns)})`]
        : [],
    ),
  ]

  return parts.sort().join(' ')
}
