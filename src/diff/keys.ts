import type { Column, ForeignKey, Index, NameRules, Table } from '../schema/type.ts'
import { KEY_KIND, PARTIAL_MARK } from './const.ts'

/**
 * What a column's keys mean, independent of the numbers the boxes give them (FK1,
 * FK2, ...): used to decide whether a column's keys changed, so a key added or
 * removed elsewhere in the table does not mark the column. A foreign key means its
 * columns and the table it points at; a unique key means its columns. Ordinary
 * indexes are not keys and are left out.
 */
export const buildKeySignature = (table: Table, column: Column, names: NameRules) => {
  const parts = [
    ...(column.pk > 0 ? [KEY_KIND.PRIMARY_KEY as string] : []),
    ...table.foreignKeys
      .filter((fk) => fk.columns.some((c) => names.isSame(c, column.name)))
      .map((fk) => toForeignKeyMeaning(fk, names)),
    ...table.indexes.flatMap((idx) =>
      idx.unique && idx.columns?.some((c) => names.isSame(c, column.name))
        ? [toIndexMeaning(KEY_KIND.UNIQUE, idx, names)]
        : [],
    ),
  ]

  return parts.sort().join(' ')
}

/** A foreign key by its columns and the table it points at: `FK(a,b)→stores`. */
export const toForeignKeyMeaning = (fk: ForeignKey, names: NameRules) =>
  `${KEY_KIND.FOREIGN_KEY}(${toColumnSet(fk.columns, names)})→${names.toKey(fk.refTable)}`

/** An index by its kind and columns: `UQ*(email)`. */
export const toIndexMeaning = (kind: string, index: Index, names: NameRules) =>
  `${kind}${index.partial ? PARTIAL_MARK : ''}(${toColumnSet(index.columns ?? [], names)})`

const toColumnSet = (columns: readonly string[], names: NameRules) =>
  columns.map(names.toKey).sort().join(',')
