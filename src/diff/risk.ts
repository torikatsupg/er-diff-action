import { ACTION, OTHER_KIND } from '../schema/const.ts'
import { createNameRules } from '../schema/name.ts'
import type {
  Column,
  Dialect,
  ForeignKey,
  Index,
  NameRules,
  OtherObject,
  Table,
} from '../schema/type.ts'
import { EMPTY_MARK, RISK_KIND, STATUS } from './const.ts'
import { describeIndexKeys, listPrimaryKey } from './diff.ts'
import type { ColumnDiff, Risk, RiskKind, SchemaDiff, TableDiff } from './type.ts'

/**
 * Changes that can fail on existing data, lose data or break code that uses the old
 * schema, for the reviewer to look at first. New tables hold no data yet, so only
 * changes to tables that exist on both sides count (besides dropping a table).
 * How long a change locks a table is not judged.
 */
export const findRisks = (diff: SchemaDiff, dialect: Dialect): Risk[] => {
  const names = createNameRules(dialect)
  const tableRisks = [...diff.tables.values()].flatMap((td) => listTableRisks(td, names))
  const removed = diff.others.removed.map(
    (o): Risk => ({
      kind: RISK_KIND.OTHER_REMOVED,
      table: o.table,
      object: `${o.kind} ${o.name}`,
    }),
  )
  // Objects the diagram does not draw can break on their own, so a new definition counts.
  const added = diff.others.added.map((o) =>
    toOtherRisk(o, RISK_KIND.OTHER_ADDED, RISK_KIND.CHECK_ADDED),
  )
  const changed = diff.others.changed.map((o) =>
    toOtherRisk(o, RISK_KIND.OTHER_CHANGED, RISK_KIND.CHECK_CHANGED),
  )

  return [...tableRisks, ...removed, ...added, ...changed]
}

const listTableRisks = (td: TableDiff, names: NameRules): Risk[] => {
  if (td.status === STATUS.REMOVED) {
    return [
      {
        kind: RISK_KIND.TABLE_REMOVED,
        table: td.name,
        object: td.name,
      },
    ]
  }

  const renamed = td.renamedFrom
    ? [
        {
          kind: RISK_KIND.TABLE_RENAMED,
          table: td.name,
          object: `${td.renamedFrom} → ${td.name}`,
        },
      ]
    : []
  const { before, after } = td
  if (!before || !after) {
    return renamed
  }

  return [
    ...renamed,
    ...listPrimaryKeyRisks(td, before, after, names),
    ...listColumnRisks(td),
    ...listUniqueRisks(td, after, names),
    ...listForeignKeyRisks(td, before, after, names),
  ]
}

/** A new or changed CHECK can fail on existing rows, so it has its own kind. */
const toOtherRisk = (o: OtherObject, kind: RiskKind, checkKind: RiskKind): Risk =>
  o.kind === OTHER_KIND.CHECK
    ? {
        kind: checkKind,
        table: o.table,
        object: o.name,
      }
    : {
        kind,
        table: o.table,
        object: `${o.kind} ${o.name}`,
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
      object: `${td.name}: ${formatKey(old)} → ${formatKey(now)}`,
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
              object: `${td.name}.${before.name}`,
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
              object: `${td.name}.${before.renamedFrom} → ${after.name}`,
            },
          ]
        : []
    const notNull = findNotNullRisk(cd, after).map(
      (kind): Risk => ({
        kind,
        table: td.name,
        object: `${td.name}.${after.name}`,
      }),
    )
    const typeChanged =
      cd.status === STATUS.CHANGED && cd.changed.type && before
        ? [
            {
              kind: RISK_KIND.TYPE_CHANGED,
              table: td.name,
              object: `${td.name}.${after.name}: ${before.type || EMPTY_MARK} → ${after.type || EMPTY_MARK}`,
            },
          ]
        : []

    return [...renamed, ...notNull, ...typeChanged]
  })

const findNotNullRisk = (cd: ColumnDiff, col: Column) => {
  if (!col.notNull) {
    return []
  }
  // A new column with a default is filled in; a default does not fill the NULLs an
  // existing column already holds, so that change counts even with one.
  if (cd.status === STATUS.ADDED) {
    return col.default === null ? [RISK_KIND.NOT_NULL_ADDED] : []
  }

  return cd.changed.notNull ? [RISK_KIND.NOT_NULL_SET] : []
}

/**
 * A new unique key can fail on existing rows, unless it holds every primary key column.
 * A dropped one is always listed: a foreign key may reference it. A paired key is one
 * line; non-unique indexes cannot fail, so they are left out.
 */
const listUniqueRisks = (td: TableDiff, after: Table, names: NameRules): Risk[] => {
  const { added, removed, changed } = td.indexes
  const describeKeys = (idx: Index) => `${td.name}${describeIndexKeys(idx, names)}`
  const toDropped = (idx: Index) => ({
    kind: RISK_KIND.UNIQUE_REMOVED,
    table: td.name,
    object: describeKeys(idx),
  })

  return [
    ...added
      .filter(
        (idx) =>
          idx.unique &&
          !changed.some((c) => c.after === idx) &&
          !isImpliedByPrimaryKey(idx, after, names),
      )
      .map((idx) => ({
        kind: RISK_KIND.UNIQUE_ADDED,
        table: td.name,
        object: describeKeys(idx),
      })),
    ...changed
      .filter((c) => c.after.unique)
      .map((c) =>
        isImpliedByPrimaryKey(c.after, after, names)
          ? toDropped(c.before)
          : {
              kind: RISK_KIND.UNIQUE_CHANGED,
              table: td.name,
              object: `${td.name}: ${describeIndexKeys(c.before, names)} → ${describeIndexKeys(c.after, names)}`,
            },
      ),
    ...removed.filter((idx) => idx.unique && !changed.some((c) => c.before === idx)).map(toDropped),
  ]
}

/** Rows are unique by their primary key already, so a key that holds all of it cannot fail. */
const isImpliedByPrimaryKey = (idx: Index, table: Table, names: NameRules) => {
  const primaryKey = listPrimaryKey(table)
  const columns = idx.columns ?? []

  return primaryKey.length > 0 && primaryKey.every((pk) => columns.some((c) => names.isSame(c, pk)))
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
      object: `${td.name}(${fk.columns.join(', ')}) to ${fk.refTable}`,
    }))
  const cascading = after.foreignKeys.flatMap((fk) => {
    const old = before.foreignKeys.find((o) => hasSameColumns(o, fk, names))
    return fk.onDelete === ACTION.CASCADE && old && old.onDelete !== ACTION.CASCADE
      ? [
          {
            kind: RISK_KIND.ON_DELETE_CASCADE,
            table: td.name,
            object: `${td.name}(${fk.columns.join(', ')}) to ${fk.refTable} (was ${old.onDelete})`,
          },
        ]
      : []
  })

  return [...added, ...cascading]
}

const formatKey = (columns: readonly string[]) =>
  columns.length === 0 ? EMPTY_MARK : `(${columns.join(', ')})`

const hasSameColumns = (x: ForeignKey, y: ForeignKey, names: NameRules) =>
  x.columns.length === y.columns.length &&
  x.columns.every((c, i) => names.isSame(c, y.columns[i] ?? ''))
