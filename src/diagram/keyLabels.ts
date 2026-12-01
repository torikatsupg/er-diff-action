import { PARTIAL_MARK } from '../diff/const.ts'
import { toForeignKeyMeaning, toIndexMeaning } from '../diff/keys.ts'
import type { NameRules, Table } from '../schema/type.ts'
import { KEY_LABEL } from './const.ts'
import type { KeyKind, KeyLabels, KeyMark } from './type.ts'

/**
 * Key markers of every column of a table, as drawn in the box: PK, FK, UQ (unique
 * index or constraint) and IX (other indexes); the last two get "*" when partial.
 * When a table has more than one key of a kind, or a key spans several columns, the
 * keys are numbered (FK1, FK2, ...) so it is clear which columns belong together.
 */
export const buildKeyLabels = (table: Table, names: NameRules): KeyLabels => {
  const primaryKeyMarks = table.columns
    .filter((c) => c.pk > 0)
    .map((c) => ({
      column: c.name,
      kind: KEY_LABEL.PRIMARY_KEY,
      label: KEY_LABEL.PRIMARY_KEY as string,
      meaning: KEY_LABEL.PRIMARY_KEY as string,
    }))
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
  const marks = [
    ...primaryKeyMarks,
    ...foreignKeys.flatMap((group) => listMarks(group, toForeignKeyMeaning(group.item, names))),
    ...indexGroups.flatMap((group) =>
      listMarks(group, toIndexMeaning(group.kind, group.item, names)),
    ),
  ]
  const labelByIndex = new Map(indexGroups.map((group) => [group.item, group.label]))

  return {
    columns: new Map(
      table.columns.map((c): [string, KeyMark[]] => {
        const own = marks.filter((m) => names.isSame(m.column, c.name))

        return [
          names.toKey(c.name),
          own.filter((m, i) => own.findIndex((other) => other.label === m.label) === i),
        ]
      }),
    ),
    foreignKeys: foreignKeys.map((group) => group.label),
    indexes: table.indexes.flatMap((idx) => labelByIndex.get(idx) ?? []),
  }
}

/** Numbers the keys of one kind only when a number is needed to tell them apart. */
const labelGroups = <T>(
  kind: KeyKind,
  items: readonly T[],
  listColumns: (item: T) => readonly string[],
) => {
  const isNumbered = items.length > 1 || items.some((item) => listColumns(item).length > 1)

  return items.map((item, i) => ({
    item,
    kind,
    columns: listColumns(item),
    label: isNumbered ? `${kind}${i + 1}` : (kind as string),
  }))
}

const listMarks = (
  group: { kind: KeyKind; columns: readonly string[]; label: string },
  meaning: string,
) =>
  group.columns.map((column) => ({
    column,
    kind: group.kind,
    label: group.label,
    meaning,
  }))
