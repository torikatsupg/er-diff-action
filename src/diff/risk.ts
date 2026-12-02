import { ACTION } from '../schema/const.ts'
import { createNameRules } from '../schema/name.ts'
import type { Column, Dialect, ForeignKey, NameRules, Table } from '../schema/type.ts'
import { EMPTY_MARK, RISK_KIND, STATUS } from './const.ts'
import { describeIndex, describeIndexKeys } from './diff.ts'
import type { ColumnDiff, IndexChange, Risk, SchemaDiff, TableDiff } from './type.ts'

/**
 * Changes that can fail on existing data, lose data or lock tables, for the reviewer
 * to look at first. New tables hold no data yet, so only changes to tables that exist
 * on both sides count (besides dropping a table).
 */
export const findRisks = (diff: SchemaDiff, dialect: Dialect): Risk[] => {
  const names = createNameRules(dialect)
  const tableRisks = [...diff.tables.values()].flatMap((td) => listTableRisks(td, names))
  const removed = diff.others.removed.map(
    (o): Risk => ({
      kind: RISK_KIND.OTHER_REMOVED,
      table: o.table,
      text: `Drops ${o.kind} ${o.name}`,
    }),
  )
  const added = diff.others.added.map(
    (o): Risk => ({
      kind: RISK_KIND.OTHER_ADDED,
      table: o.table,
      text: `Adds ${o.kind} ${o.name}`,
    }),
  )
  // Objects the diagram does not draw can break on their own, so a new definition counts.
  const changed = diff.others.changed.map(
    (o): Risk => ({
      kind: RISK_KIND.OTHER_CHANGED,
      table: o.table,
      text: `Changes ${o.kind} ${o.name}`,
    }),
  )

  return [...tableRisks, ...removed, ...added, ...changed]
}

const listTableRisks = (td: TableDiff, names: NameRules): Risk[] => {
  if (td.status === STATUS.REMOVED) {
    return [
      {
        kind: RISK_KIND.TABLE_REMOVED,
        table: td.name,
        text: `Drops table ${td.name}`,
      },
    ]
  }

  const renamed = td.renamedFrom
    ? [
        {
          kind: RISK_KIND.TABLE_RENAMED,
          table: td.name,
          text: `Renames table ${td.renamedFrom} to ${td.name}`,
        },
      ]
    : []
  const { before, after } = td
  if (!before || !after) {
    return renamed
  }

  const { changed } = td.indexes
  const describeChange = (c: IndexChange) =>
    `Changes ${describeIndex(c.before, names)} on ${td.name} to ${describeIndexKeys(c.after, names)}`

  // A paired index is one line: a new unique key can still fail on existing rows.
  return [
    ...renamed,
    ...listPrimaryKeyRisks(td, before, after, names),
    ...listColumnRisks(td),
    ...td.indexes.added
      .filter((idx) => idx.unique && !changed.some((c) => c.after === idx))
      .map((idx) => ({
        kind: RISK_KIND.UNIQUE_ADDED,
        table: td.name,
        text: `Adds a unique constraint on ${td.name} ${describeIndexKeys(idx, names)}`,
      })),
    ...changed
      .filter((c) => c.after.unique)
      .map((c) => ({
        kind: RISK_KIND.UNIQUE_CHANGED,
        table: td.name,
        text: describeChange(c),
      })),
    ...listForeignKeyRisks(td, before, after, names),
    ...td.indexes.removed
      .filter((idx) => !changed.some((c) => c.before === idx))
      .map((idx) => ({
        kind: RISK_KIND.INDEX_REMOVED,
        table: td.name,
        text: `Drops ${describeIndex(idx, names)} on ${td.name}`,
      })),
    ...changed
      .filter((c) => !c.after.unique)
      .map((c) => ({
        kind: RISK_KIND.INDEX_CHANGED,
        table: td.name,
        text: describeChange(c),
      })),
  ]
}

/** A new key rejects rows that were valid, and an old key's lookups stop being unique. */
const listPrimaryKeyRisks = (td: TableDiff, before: Table, after: Table, names: NameRules) => {
  const old = listPrimaryKey(before)
  const now = listPrimaryKey(after)
  if (names.isSameSet(old, now)) {
    return []
  }

  return [
    {
      kind: RISK_KIND.PRIMARY_KEY_CHANGED,
      table: td.name,
      text: `Changes the primary key of ${td.name}: ${formatKey(old)} → ${formatKey(now)}`,
    },
  ]
}

const listColumnRisks = (td: TableDiff) =>
  [...td.columns.values()].flatMap((cd): Risk[] => {
    const { before, after } = cd
    if (cd.status === STATUS.REMOVED) {
      return before
        ? [
            {
              kind: RISK_KIND.COLUMN_REMOVED,
              table: td.name,
              text: `Drops column ${td.name}.${before.name}`,
            },
          ]
        : []
    }
    if (!after) {
      return []
    }

    // Code that still uses the old name breaks, as with a renamed table.
    const renamed =
      cd.changed.name && before?.renamedFrom
        ? [
            {
              kind: RISK_KIND.COLUMN_RENAMED,
              table: td.name,
              text: `Renames column ${td.name}.${before.renamedFrom} to ${after.name}`,
            },
          ]
        : []
    const notNull = describeNotNullRisks(td.name, cd, after).map(
      (text): Risk => ({
        kind: RISK_KIND.NOT_NULL,
        table: td.name,
        text,
      }),
    )
    const typeChanged =
      cd.status === STATUS.CHANGED && cd.changed.type && before
        ? [
            {
              kind: RISK_KIND.TYPE_CHANGED,
              table: td.name,
              text: `Changes the type of ${td.name}.${after.name}: ${before.type || EMPTY_MARK} → ${after.type || EMPTY_MARK}`,
            },
          ]
        : []

    return [...renamed, ...notNull, ...typeChanged]
  })

const describeNotNullRisks = (tableName: string, cd: ColumnDiff, col: Column) => {
  const name = `${tableName}.${col.name}`
  if (!col.notNull) {
    return []
  }
  // A new column with a default is filled in; a default does not fill the NULLs an
  // existing column already holds, so that change counts even with one.
  if (cd.status === STATUS.ADDED) {
    return col.default === null ? [`Adds NOT NULL column ${name} without a default`] : []
  }
  if (!cd.changed.notNull) {
    return []
  }

  return col.default === null
    ? [`Makes column NOT NULL ${name} without a default`]
    : [`Makes column NOT NULL ${name}; its default does not fill existing NULLs`]
}

const listForeignKeyRisks = (
  td: TableDiff,
  before: Table,
  after: Table,
  names: NameRules,
): Risk[] => {
  // Any foreign key whose columns and target did not exist before, including one
  // drawn as the same line with other columns. A key that only changed its
  // ON DELETE / ON UPDATE is not new.
  const added = after.foreignKeys
    .filter(
      (fk) =>
        !before.foreignKeys.some(
          (o) => hasSameColumns(o, fk, names) && names.isSame(o.refTable, fk.refTable),
        ),
    )
    .map((fk) => ({
      kind: RISK_KIND.FOREIGN_KEY_ADDED,
      table: td.name,
      text: `Adds a foreign key ${td.name}(${fk.columns.join(', ')}) → ${fk.refTable}(${fk.refColumns.join(', ')})`,
    }))
  const cascading = after.foreignKeys.flatMap((fk) => {
    const old = before.foreignKeys.find((o) => hasSameColumns(o, fk, names))
    return fk.onDelete === ACTION.CASCADE && old && old.onDelete !== ACTION.CASCADE
      ? [
          {
            kind: RISK_KIND.ON_DELETE_CASCADE,
            table: td.name,
            text: `Changes ON DELETE of ${td.name}(${fk.columns.join(', ')}) → ${fk.refTable} to CASCADE (was ${old.onDelete})`,
          },
        ]
      : []
  })

  return [...added, ...cascading]
}

const listPrimaryKey = (table: Table) =>
  table.columns
    .filter((c) => c.pk > 0)
    .sort((x, y) => x.pk - y.pk)
    .map((c) => c.name)

const formatKey = (columns: readonly string[]) =>
  columns.length === 0 ? EMPTY_MARK : `(${columns.join(', ')})`

const hasSameColumns = (x: ForeignKey, y: ForeignKey, names: NameRules) =>
  x.columns.length === y.columns.length &&
  x.columns.every((c, i) => names.isSame(c, y.columns[i] ?? ''))
