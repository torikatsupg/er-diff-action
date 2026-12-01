import { PARTIAL_MARK } from '../diff/const.ts'
import { toForeignKeyMeaning, toIndexMeaning } from '../diff/keys.ts'
import type { Index, NameRules, Table } from '../schema/type.ts'
import { KEY_LABEL } from './const.ts'
import type { KeyLabels, KeyMark } from './type.ts'

/**
 * Key markers of every column of a table, as drawn in the box: PK, FK, UQ (unique
 * index or constraint) and IX (other indexes); the last two get "*" when partial.
 * Keys are not numbered: a column lists every key it takes part in, with what each
 * key means, and the box draws each marker once.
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
  const foreignKeyMarks = table.foreignKeys.flatMap((fk) =>
    fk.columns.map((column) => ({
      column,
      kind: KEY_LABEL.FOREIGN_KEY,
      label: KEY_LABEL.FOREIGN_KEY as string,
      meaning: toForeignKeyMeaning(fk, names),
    })),
  )
  // Every unique index is UQ (a partial one is unique only for the rows its WHERE
  // clause selects); every other index is IX. An expression index belongs to no
  // column, so it marks nothing.
  const indexMarks = table.indexes.flatMap((idx) => {
    const kind = idx.unique ? KEY_LABEL.UNIQUE : KEY_LABEL.INDEX

    return (idx.columns ?? []).map((column) => ({
      column,
      kind,
      label: toIndexLabel(idx),
      meaning: toIndexMeaning(kind, idx, names),
    }))
  })
  const marks = [...primaryKeyMarks, ...foreignKeyMarks, ...indexMarks]

  return {
    columns: new Map(
      table.columns.map((c): [string, KeyMark[]] => [
        names.toKey(c.name),
        marks.filter((m) => names.isSame(m.column, c.name)),
      ]),
    ),
  }
}

/** UQ or IX, with "*" for a partial index. */
export const toIndexLabel = (index: Index) =>
  `${index.unique ? KEY_LABEL.UNIQUE : KEY_LABEL.INDEX}${index.partial ? PARTIAL_MARK : ''}`
