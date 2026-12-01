import { isSameName, nameKey } from '../schema/name.ts'
import type { Column, Table } from '../schema/type.ts'
import { KEY_LABEL, PARTIAL_MARK } from './const.ts'
import type { KeyLabels } from './type.ts'

/**
 * Key markers of every column of a table, as drawn in the box: PK, FK, UQ (unique
 * index or constraint) and IX (other indexes); the last two get "*" when partial.
 * When a table has more than one key of a kind, or a key spans several columns, the
 * keys are numbered (FK1, FK2, ...) so it is clear which columns belong together.
 */
export const buildKeyLabels = (table: Table): KeyLabels => {
  const primaryKeyMarks = table.columns
    .filter((c) => c.pk > 0)
    .map((c) => ({ column: c.name, label: KEY_LABEL.PRIMARY_KEY as string }))
  const foreignKeys = labelGroups(KEY_LABEL.FOREIGN_KEY, table.foreignKeys, (fk) => fk.columns)
  // Every unique index is UQ (a partial one is unique only for the rows its WHERE
  // clause selects); every other index is IX. An expression index belongs to no
  // column, so it is numbered but marks nothing.
  const uniques = labelGroups(
    KEY_LABEL.UNIQUE,
    table.indexes.filter((i) => i.unique),
    (idx) => idx.columns ?? [],
  )
  const ordinaries = labelGroups(
    KEY_LABEL.INDEX,
    table.indexes.filter((i) => !i.unique),
    (idx) => idx.columns ?? [],
  )
  const indexGroups = [...uniques, ...ordinaries].map((group) => ({
    ...group,
    label: group.item.partial ? `${group.label}${PARTIAL_MARK}` : group.label,
  }))
  const marks = [...primaryKeyMarks, ...[...foreignKeys, ...indexGroups].flatMap(listMarks)]
  const labelByIndex = new Map(indexGroups.map((group) => [group.item, group.label]))

  return {
    columns: new Map(
      table.columns.map((c): [string, string[]] => [
        nameKey(c.name),
        [...new Set(marks.filter((m) => isSameName(m.column, c.name)).map((m) => m.label))],
      ]),
    ),
    foreignKeys: foreignKeys.map((group) => group.label),
    indexes: table.indexes.flatMap((idx) => labelByIndex.get(idx) ?? []),
  }
}

/**
 * What a column's keys mean, independent of numbering: used to decide whether a
 * column's keys changed. Ordinary indexes are not keys and are left out.
 */
export const buildKeySignature = (table: Table, column: Column) => {
  const toSet = (names: readonly string[]) => names.map(nameKey).sort().join(',')
  const parts = [
    ...(column.pk > 0 ? [KEY_LABEL.PRIMARY_KEY as string] : []),
    ...table.foreignKeys
      .filter((fk) => fk.columns.some((c) => isSameName(c, column.name)))
      .map((fk) => `${KEY_LABEL.FOREIGN_KEY}(${toSet(fk.columns)})`),
    ...table.indexes.flatMap((idx) =>
      idx.unique && idx.columns?.some((c) => isSameName(c, column.name))
        ? [`${KEY_LABEL.UNIQUE}${idx.partial ? PARTIAL_MARK : ''}(${toSet(idx.columns)})`]
        : [],
    ),
  ]

  return parts.sort().join(' ')
}

/** Numbers the keys of one kind only when a number is needed to tell them apart. */
const labelGroups = <T>(
  prefix: string,
  items: readonly T[],
  listColumns: (item: T) => readonly string[],
) => {
  const isNumbered = items.length > 1 || items.some((item) => listColumns(item).length > 1)

  return items.map((item, i) => ({
    item,
    columns: listColumns(item),
    label: isNumbered ? `${prefix}${i + 1}` : prefix,
  }))
}

const listMarks = (group: { columns: readonly string[]; label: string }) =>
  group.columns.map((column) => ({ column, label: group.label }))
