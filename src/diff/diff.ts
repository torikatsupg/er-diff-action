import { PAREN_PADDING } from '../schema/const.ts'
import { compareNames, createNameRules } from '../schema/name.ts'
import { collapseWhitespace, splitList } from '../schema/sql.ts'
import type {
  Column,
  ForeignKey,
  Index,
  NameRules,
  OtherObject,
  Renames,
  Schema,
  Table,
} from '../schema/type.ts'
import { deriveRelationEnds } from './cardinality.ts'
import { EMPTY_MARK, IDENTIFIER_QUOTE, MULTIPLICITY, STATUS } from './const.ts'
import type {
  ColumnDiff,
  ColumnResult,
  ForeignKeyPair,
  IndexChange,
  IndexPair,
  OthersDiff,
  RelationChange,
  SchemaDiff,
  TableDiff,
} from './type.ts'

export const diffSchemas = (before: Schema, after: Schema): SchemaDiff => {
  const names = createNameRules(after.dialect)
  const displayNameByKey = new Map(
    [...before.tables.values(), ...after.tables.values()].map((t) => [names.toKey(t.name), t.name]),
  )
  const tables = new Map(
    [...displayNameByKey.entries()]
      .sort((a, b) => compareNames(a[0], b[0]))
      .flatMap(([key, displayName]) => {
        const diff = diffTable(
          names.findTable(before.tables, displayName),
          names.findTable(after.tables, displayName),
          displayName,
          names,
          after.tables,
        )
        return diff ? [[key, diff] as const] : []
      }),
  )
  const others = diffOthers(before.others, after.others, names)

  return {
    tables,
    others,
    hasChanges:
      tables.size > 0 || others.added.length + others.removed.length + others.changed.length > 0,
  }
}

/**
 * Applies table renames to the base schema, so a renamed table is compared with
 * itself and foreign keys that point at it keep pointing at it, and marks the
 * renamed columns. `before` was read after the column renames ran on the
 * database (loadRenamed), which rewrote the keys, foreign keys and indexes that
 * use them; a column whose rename the database refused keeps its old name and
 * is not marked. `renames` are the ones that took effect (filterEffectiveRenames).
 */
export const applyRenames = (before: Schema, renames: Renames): Schema => {
  if (renames.tables.length === 0 && renames.columns.length === 0) {
    return before
  }

  const names = createNameRules(before.dialect)
  const renameTable = (name: string) =>
    renames.tables.find((r) => names.isSame(r.from, name))?.to ?? name
  // Column renames name the table as it is in the base.
  const findColumnRename = (table: string, column: string) =>
    renames.columns.find((r) => names.isSame(r.table, table) && names.isSame(r.to, column))
  const entries = [...before.tables.values()].map((t): [string, Table] => {
    const name = renameTable(t.name)
    // A rename recorded by an earlier step is replaced by the one applied now.
    const { renamedFrom: _earlier, ...rest } = t

    return [
      name,
      {
        ...rest,
        name,
        ...(name === t.name ? {} : { renamedFrom: t.name }),
        columns: t.columns.map((c) => {
          const rename = findColumnRename(t.name, c.name)

          return rename ? { ...c, renamedFrom: rename.from } : c
        }),
        foreignKeys: t.foreignKeys.map((fk) => ({ ...fk, refTable: renameTable(fk.refTable) })),
      },
    ]
  })

  return {
    ...before,
    tables: new Map(entries.sort((a, b) => compareNames(a[0], b[0]))),
    others: before.others.map((o) => ({
      ...o,
      table: o.table === null ? null : renameTable(o.table),
    })),
  }
}

export const describeIndex = (index: Index, names: NameRules) => {
  const kind = index.unique ? 'unique index' : 'index'

  return `${index.partial ? 'partial ' : ''}${kind} ${describeIndexKeys(index, names)}`
}

/** The columns of a table's primary key, in the key's order. */
export const listPrimaryKey = (table: Table) =>
  table.columns
    .filter((c) => c.pk > 0)
    .sort((a, b) => a.pk - b.pk)
    .map((c) => c.name)

/** The keys of an index and its WHERE clause: "(a, b) WHERE c". */
export const describeIndexKeys = (index: Index, names: NameRules) => {
  const { keys, where } = formatIndexParts(index, names)

  return `(${keys})${where ? ` WHERE ${where}` : ''}`
}

/**
 * The keys and the WHERE clause of an index as shown, which only the display
 * reads: the database's own quotes taken off the names that do not need them,
 * and the keys separated by ", ", as in the other rows. The signature, the
 * pairing and the key markers keep reading the text as the database wrote it.
 */
export const formatIndexParts = (index: Index, names: NameRules) => ({
  keys: splitList(index.keys).map(names.unquote).join(', '),
  where: index.where === null ? null : names.unquote(index.where),
})

const diffTable = (
  before: Table | undefined,
  after: Table | undefined,
  displayName: string,
  names: NameRules,
  afterTables: Map<string, Table>,
): TableDiff | undefined => {
  if (before && !after) {
    return {
      name: displayName,
      status: STATUS.REMOVED,
      before,
      after: null,
      columns: new Map(
        before.columns.map((c): [string, ColumnDiff] => [
          names.toKey(c.name),
          {
            status: STATUS.REMOVED,
            before: c,
            after: null,
            changed: {},
          },
        ]),
      ),
      relations: {
        removed: [...before.foreignKeys],
        added: [],
        changed: [],
        moved: [],
      },
      indexes: {
        removed: [...before.indexes],
        added: [],
        changed: [],
      },
      notes: ['table removed'],
    }
  }
  if (after && !before) {
    return {
      name: after.name,
      status: STATUS.ADDED,
      before: null,
      after,
      columns: new Map(
        after.columns.map((c): [string, ColumnDiff] => [
          names.toKey(c.name),
          {
            status: STATUS.ADDED,
            before: null,
            after: c,
            changed: {},
          },
        ]),
      ),
      relations: {
        removed: [],
        added: [...after.foreignKeys],
        changed: [],
        moved: [],
      },
      indexes: {
        removed: [],
        added: [...after.indexes],
        changed: [],
      },
      notes: ['table added'],
    }
  }
  if (!before || !after) {
    return undefined
  }

  const renamedNotes = before.renamedFrom ? [`table renamed from ${before.renamedFrom}`] : []
  const columns = diffColumns(before, after, names)
  const primaryKeyNotes = describePrimaryKeyChange(before, after, names)
  const relations = diffRelations(before, after, names, afterTables)
  const indexes = diffIndexes(before, after, names)
  const notes = [
    ...renamedNotes,
    ...columns.notes,
    ...primaryKeyNotes,
    ...relations.notes,
    ...indexes.notes,
  ]
  if (notes.length === 0) {
    return undefined
  }

  return {
    name: after.name,
    status: STATUS.CHANGED,
    before,
    after,
    columns: columns.diffs,
    relations: relations.diff,
    indexes: indexes.diff,
    ...(before.renamedFrom ? { renamedFrom: before.renamedFrom } : {}),
    notes,
  }
}

const diffColumns = (before: Table, after: Table, names: NameRules) => {
  const results = before.columns.flatMap((bc): ColumnResult[] => {
    const key = names.toKey(bc.name)
    const ac = after.columns.find((c) => names.isSame(c.name, bc.name))
    if (!ac) {
      const diff = {
        status: STATUS.REMOVED,
        before: bc,
        after: null,
        changed: {},
      } satisfies ColumnDiff
      return [
        {
          key,
          diff,
          note: `column ${bc.name} removed`,
          isRemoved: true,
        },
      ]
    }

    const { diff, what } = compareColumn(bc, ac)
    return what.length > 0
      ? [
          {
            key,
            diff,
            note: `column ${ac.name}: ${what.join('; ')}`,
            isRemoved: false,
          },
        ]
      : []
  })
  const added = after.columns.filter(
    (ac) => !before.columns.some((c) => names.isSame(c.name, ac.name)),
  )

  // Columns keep the order of the base, then the added ones.
  return {
    diffs: new Map<string, ColumnDiff>([
      ...results.map((r): [string, ColumnDiff] => [r.key, r.diff]),
      ...added.map((c): [string, ColumnDiff] => [
        names.toKey(c.name),
        {
          status: STATUS.ADDED,
          before: null,
          after: c,
          changed: {},
        },
      ]),
    ]),
    notes: [
      ...results.filter((r) => !r.isRemoved).map((r) => r.note),
      ...results.filter((r) => r.isRemoved).map((r) => r.note),
      ...added.map((c) => `column ${c.name} added`),
    ],
  }
}

/**
 * Only the column's own definition: the keys it takes part in are written in the
 * notes of the foreign keys, indexes and primary key instead.
 */
const compareColumn = (bc: Column, ac: Column) => {
  const isRenamed = bc.renamedFrom !== undefined
  const isTypeChanged = bc.type !== ac.type
  const isNotNullChanged = bc.notNull !== ac.notNull
  const isDefaultChanged = bc.default !== ac.default
  const what = [
    ...(bc.renamedFrom === undefined ? [] : [`renamed from ${bc.renamedFrom}`]),
    ...(isTypeChanged ? [`type ${bc.type || EMPTY_MARK} → ${ac.type || EMPTY_MARK}`] : []),
    ...(isNotNullChanged ? [ac.notNull ? 'NULL → NOT NULL' : 'NOT NULL → NULL'] : []),
    ...(isDefaultChanged
      ? [`default ${bc.default ?? EMPTY_MARK} → ${ac.default ?? EMPTY_MARK}`]
      : []),
  ]
  const diff = {
    status: STATUS.CHANGED,
    before: bc,
    after: ac,
    changed: {
      ...(isRenamed ? { name: true as const } : {}),
      ...(isTypeChanged ? { type: true as const } : {}),
      ...(isNotNullChanged ? { notNull: true as const } : {}),
      ...(isDefaultChanged ? { default: true as const } : {}),
    },
  } satisfies ColumnDiff

  return { diff, what }
}

/** The primary key, in its order, when it was added, dropped or moved to other columns. */
const describePrimaryKeyChange = (before: Table, after: Table, names: NameRules) => {
  const old = listPrimaryKey(before)
  const now = listPrimaryKey(after)
  const toText = (columns: readonly string[]) => `(${columns.join(', ')})`
  if (names.toKey(old.join(',')) === names.toKey(now.join(','))) {
    return []
  }

  if (old.length === 0) {
    return [`primary key ${toText(now)} added`]
  }

  if (now.length === 0) {
    return [`primary key ${toText(old)} removed`]
  }

  return [`primary key: columns ${toText(old)} → ${toText(now)}`]
}

/**
 * Pairs each foreign key of the base with a foreign key of the head. Unchanged first.
 * Then the same constraint changed, as far as the schema says it is the same: a named
 * constraint (PostgreSQL) keeps its name, an unnamed one (SQLite) keeps its columns.
 * Either way it must still point at the same table. Then, named or not, the only one
 * left on each side that points at a table. Of the rest, the only one removed and the
 * only one added may be one moved to another parent (findMove). Anything else is a
 * constraint removed and one added.
 */
const diffRelations = (
  before: Table,
  after: Table,
  names: NameRules,
  afterTables: Map<string, Table>,
) => {
  const unchanged = pairForeignKeys(
    before.foreignKeys,
    after.foreignKeys,
    (o, n) => describeLine(before, o, names) === describeLine(after, n, names),
  )
  const joinColumns = (fk: ForeignKey) => fk.columns.map(names.toKey).join(',')
  const same = pairForeignKeys(unchanged.removed, unchanged.added, (o, n) => {
    if (!names.isSame(o.refTable, n.refTable)) {
      return false
    }
    if (o.name && n.name) {
      return o.name === n.name
    }
    return !o.name && !n.name && joinColumns(o) === joinColumns(n)
  })
  // Once its columns changed, a constraint has nothing but its table to tell it by: an
  // unnamed one has no name, and tools such as drizzle and Prisma derive the name from
  // the columns. So two of them to the same table cannot be told apart.
  const isAloneToTable = (fk: ForeignKey, list: readonly ForeignKey[]) =>
    list.every((other) => other === fk || !names.isSame(other.refTable, fk.refTable))
  const alone = pairForeignKeys(
    same.removed,
    same.added,
    (o, n) =>
      names.isSame(o.refTable, n.refTable) &&
      isAloneToTable(o, same.removed) &&
      isAloneToTable(n, same.added),
  )
  const moved = findMove(after, alone.removed, alone.added, afterTables, names)
  const removed = alone.removed.filter((old) => !moved.some((m) => m.before === old))
  const added = alone.added.filter((n) => !moved.some((m) => m.after === n))
  const changed = [...same.pairs, ...alone.pairs].map(
    (pair): RelationChange => ({
      ...pair,
      what: describeRelationChanges(before, pair.before, after, pair.after, names),
    }),
  )
  const describeKey = (fk: ForeignKey) => `(${fk.columns.join(', ')}) to ${fk.refTable}`
  const notes = [
    ...changed.map((c) => `foreign key ${describeKey(c.after)}: ${c.what.join('; ')}`),
    ...moved.map((m) => `foreign key ${describeKey(m.before)} moved to ${describeKey(m.after)}`),
    ...removed.flatMap((old) => {
      const replacement = added.find((n) => joinColumns(n) === joinColumns(old))
      return replacement
        ? [`foreign key (${old.columns.join(', ')}): now references ${replacement.refTable}`]
        : [`foreign key ${describeKey(old)} removed`]
    }),
    ...added
      .filter((fk) => !removed.some((o) => joinColumns(o) === joinColumns(fk)))
      .map((fk) => `foreign key ${describeKey(fk)} added`),
  ]

  return {
    diff: {
      removed,
      added,
      changed,
      moved,
    },
    notes,
  }
}

const pairForeignKeys = (
  removed: readonly ForeignKey[],
  added: readonly ForeignKey[],
  isMatch: (before: ForeignKey, after: ForeignKey) => boolean,
) => {
  // Each foreign key of the head pairs with at most one of the base, the first that fits.
  const taken = new Set<ForeignKey>()
  const pairs = removed.flatMap((old): ForeignKeyPair[] => {
    const match = added.find((n) => !taken.has(n) && isMatch(old, n))
    if (!match) {
      return []
    }

    taken.add(match)
    return [{ before: old, after: match }]
  })

  return {
    pairs,
    removed: removed.filter((old) => !pairs.some((p) => p.before === old)),
    added: added.filter((n) => !taken.has(n)),
  }
}

/** Everything that makes a line look different, plus the columns it joins. */
const describeLine = (table: Table, fk: ForeignKey, names: NameRules) => {
  const ends = deriveRelationEnds(table, fk, names)
  const line = [fk.refTable, ends.parent, ends.child, fk.onDelete, fk.onUpdate].join('|')

  return `${names.toKey(line)}#${names.toKey(`${fk.columns.join(',')}>${fk.refColumns.join(',')}`)}`
}

/**
 * The foreign key moved to another parent: the only one removed and the only one
 * added, the new key holds all the old key's columns, the columns it adds are NOT
 * NULL, and the new parent's own foreign key takes the old columns on to the old
 * parent. Both the new key and the new parent's key keep the old key's ON DELETE and
 * ON UPDATE. Every row then still reaches the old parent through the new one, the same
 * way, so the old line tells nothing the new line does not.
 */
const findMove = (
  after: Table,
  removed: readonly ForeignKey[],
  added: readonly ForeignKey[],
  afterTables: Map<string, Table>,
  names: NameRules,
): ForeignKeyPair[] => {
  const [old, ...otherRemoved] = removed
  const [now, ...otherAdded] = added
  if (!old || !now || otherRemoved.length > 0 || otherAdded.length > 0) {
    return []
  }

  const refColumnByColumn = new Map(
    now.columns.map((column, i) => [names.toKey(column), now.refColumns[i] ?? '']),
  )
  const carried = old.columns.flatMap((column) => refColumnByColumn.get(names.toKey(column)) ?? [])
  const toPairs = (columns: readonly string[], refColumns: readonly string[]) =>
    columns
      .map((column, i) => names.toKey(`${column}>${refColumns[i] ?? ''}`))
      .sort()
      .join(',')
  // A move must not hide a change in what a delete or update of the old parent does.
  const hasSameActions = (fk: ForeignKey) =>
    fk.onDelete === old.onDelete && fk.onUpdate === old.onUpdate
  const isCarriedOn = (fk: ForeignKey) =>
    names.isSame(fk.refTable, old.refTable) &&
    toPairs(fk.columns, fk.refColumns) === toPairs(carried, old.refColumns) &&
    hasSameActions(fk)
  // A NULL in any column of a key skips its check (MATCH SIMPLE), so a nullable
  // added column would let a row escape the old parent.
  const areAddedNotNull = now.columns
    .filter((column) => !old.columns.some((c) => names.isSame(c, column)))
    .every((column) => after.columns.some((c) => names.isSame(c.name, column) && c.notNull))
  const isMove =
    carried.length === old.columns.length &&
    areAddedNotNull &&
    hasSameActions(now) &&
    (names.findTable(afterTables, now.refTable)?.foreignKeys.some(isCarriedOn) ?? false)

  return isMove ? [{ before: old, after: now }] : []
}

const describeRelationChanges = (
  before: Table,
  old: ForeignKey,
  after: Table,
  now: ForeignKey,
  names: NameRules,
) => {
  const list = (columns: readonly string[]) => columns.join(', ')
  const areColumnsChanged = names.toKey(list(old.columns)) !== names.toKey(list(now.columns))
  // When the referencing columns changed, the referenced ones usually changed with them.
  const areRefColumnsChanged =
    !areColumnsChanged && names.toKey(list(old.refColumns)) !== names.toKey(list(now.refColumns))
  // A name that changed with the columns usually only spells the new columns.
  const isNameChanged = !areColumnsChanged && old.name !== now.name
  const oldEnds = deriveRelationEnds(before, old, names)
  const nowEnds = deriveRelationEnds(after, now, names)

  // The multiplicity of each end: how many parent rows per child row ("to <parent>")
  // and how many child rows per parent row ("from <child>").
  return [
    ...(isNameChanged ? [`name ${old.name ?? EMPTY_MARK} → ${now.name ?? EMPTY_MARK}`] : []),
    ...(areColumnsChanged ? [`columns (${list(old.columns)}) → (${list(now.columns)})`] : []),
    ...(areRefColumnsChanged
      ? [`${now.refTable}(${list(old.refColumns)}) → ${now.refTable}(${list(now.refColumns)})`]
      : []),
    ...(old.onDelete === now.onDelete ? [] : [`ON DELETE ${old.onDelete} → ${now.onDelete}`]),
    ...(old.onUpdate === now.onUpdate ? [] : [`ON UPDATE ${old.onUpdate} → ${now.onUpdate}`]),
    ...(oldEnds.parent === nowEnds.parent
      ? []
      : [`to ${now.refTable} ${MULTIPLICITY[oldEnds.parent]} → ${MULTIPLICITY[nowEnds.parent]}`]),
    ...(oldEnds.child === nowEnds.child
      ? []
      : [`from ${after.name} ${MULTIPLICITY[oldEnds.child]} → ${MULTIPLICITY[nowEnds.child]}`]),
  ]
}

const diffIndexes = (before: Table, after: Table, names: NameRules) => {
  const beforeSignatures = new Set(before.indexes.map((i) => i.signature))
  const afterSignatures = new Set(after.indexes.map((i) => i.signature))
  const removed = before.indexes.filter((i) => !afterSignatures.has(i.signature))
  const added = after.indexes.filter((i) => !beforeSignatures.has(i.signature))
  const changed = pairIndexes(removed, added, names).map(
    (pair): IndexChange => ({
      ...pair,
      what: describeIndexChanges(pair.before, pair.after, names),
    }),
  )
  const isPaired = (index: Index) => changed.some((c) => c.before === index || c.after === index)

  return {
    diff: {
      removed,
      added,
      changed,
    },
    notes: [
      ...changed.map((c) => `${describeIndex(c.after, names)}: ${c.what.join('; ')}`),
      ...removed.filter((i) => !isPaired(i)).map((i) => `${describeIndex(i, names)} removed`),
      ...added.filter((i) => !isPaired(i)).map((i) => `${describeIndex(i, names)} added`),
    ],
  }
}

/**
 * Pairs a removed index with an added one only when neither has another candidate.
 * A candidate has the same kind (unique or not, partial or not) and shares a key
 * column or expression; an index with nothing in common is another index.
 */
const pairIndexes = (removed: readonly Index[], added: readonly Index[], names: NameRules) => {
  const listKeyParts = (index: Index) =>
    splitList(index.keys).map((part) =>
      names.toKey(
        collapseWhitespace(part.replace(IDENTIFIER_QUOTE, '').replace(PAREN_PADDING, '$1')),
      ),
    )
  const isCandidate = (old: Index, now: Index) =>
    old.unique === now.unique &&
    old.partial === now.partial &&
    listKeyParts(old).some((part) => listKeyParts(now).includes(part))

  return removed.flatMap((old): IndexPair[] => {
    const [now, ...otherNews] = added.filter((n) => isCandidate(old, n))
    if (!now || otherNews.length > 0) {
      return []
    }

    const [, ...otherOlds] = removed.filter((o) => isCandidate(o, now))
    return otherOlds.length === 0 ? [{ before: old, after: now }] : []
  })
}

const describeIndexChanges = (old: Index, now: Index, names: NameRules) => {
  const oldParts = formatIndexParts(old, names)
  const nowParts = formatIndexParts(now, names)
  const what = [
    ...(oldParts.keys === nowParts.keys ? [] : [`columns (${oldParts.keys}) → (${nowParts.keys})`]),
    ...(oldParts.where === nowParts.where
      ? []
      : [`WHERE ${oldParts.where ?? EMPTY_MARK} → ${nowParts.where ?? EMPTY_MARK}`]),
  ]

  // Anything else, such as the method of a PostgreSQL index, is only in the definition.
  return what.length > 0 ? what : [`definition ${old.definition} → ${now.definition}`]
}

const diffOthers = (
  before: readonly OtherObject[],
  after: readonly OtherObject[],
  names: NameRules,
): OthersDiff => {
  const toKey = (o: OtherObject) => names.toKey(`${o.kind}|${o.table ?? ''}|${o.name}`)
  const beforeByKey = new Map(before.map((o) => [toKey(o), o]))
  const afterKeys = new Set(after.map(toKey))

  return {
    added: after.filter((o) => !beforeByKey.has(toKey(o))),
    removed: before.filter((o) => !afterKeys.has(toKey(o))),
    changed: after.filter((o) => {
      const old = beforeByKey.get(toKey(o))
      return old !== undefined && old.definition !== o.definition
    }),
  }
}
