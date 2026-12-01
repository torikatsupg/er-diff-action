import { compareNames, findTable, isSameName, nameKey, useDialect } from '../schema/name.ts'
import type {
  Column,
  ForeignKey,
  Index,
  OtherObject,
  Rename,
  Schema,
  Table,
} from '../schema/type.ts'
import { deriveRelationEnds } from './cardinality.ts'
import { EMPTY_MARK, MULTIPLICITY, STATUS } from './const.ts'
import { buildKeySignature } from './keys.ts'
import type {
  ColumnDiff,
  ColumnResult,
  ForeignKeyPair,
  OthersDiff,
  RelationChange,
  SchemaDiff,
  TableDiff,
} from './type.ts'

export const diffSchemas = (before: Schema, after: Schema): SchemaDiff => {
  useDialect(after.dialect)
  const displayNameByKey = new Map(
    [...before.tables.values(), ...after.tables.values()].map((t) => [nameKey(t.name), t.name]),
  )
  const tables = new Map(
    [...displayNameByKey.entries()]
      .sort((a, b) => compareNames(a[0], b[0]))
      .flatMap(([key, displayName]) => {
        const diff = diffTable(
          findTable(before.tables, displayName),
          findTable(after.tables, displayName),
          displayName,
        )
        return diff ? [[key, diff] as const] : []
      }),
  )
  const others = diffOthers(before.others, after.others)

  return {
    tables,
    others,
    hasChanges:
      tables.size > 0 || others.added.length + others.removed.length + others.changed.length > 0,
  }
}

/**
 * Applies table renames to the base schema, so a renamed table is compared with
 * itself and foreign keys that point at it keep pointing at it. `renames` are the
 * ones that took effect (filterEffectiveRenames).
 */
export const applyRenames = (before: Schema, renames: readonly Rename[]): Schema => {
  useDialect(before.dialect)
  if (renames.length === 0) {
    return before
  }

  const renameTable = (name: string) => renames.find((r) => isSameName(r.from, name))?.to ?? name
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

export const describeIndex = (index: Index) => {
  const kind = index.unique ? 'unique index' : 'index'
  const where = index.where ? ` WHERE ${index.where}` : ''

  return `${index.partial ? 'partial ' : ''}${kind} (${index.keys})${where}`
}

/** Undefined when the table is the same on both sides. */
const diffTable = (
  before: Table | undefined,
  after: Table | undefined,
  displayName: string,
): TableDiff | undefined => {
  if (before && !after) {
    return {
      name: displayName,
      status: STATUS.REMOVED,
      columns: new Map(
        before.columns.map((c): [string, ColumnDiff] => [
          nameKey(c.name),
          { status: STATUS.REMOVED, changed: {} },
        ]),
      ),
      relations: { removed: [...before.foreignKeys], added: [], changed: [] },
      indexes: { removed: [...before.indexes], added: [] },
      notes: ['table removed'],
    }
  }
  if (after && !before) {
    return {
      name: after.name,
      status: STATUS.ADDED,
      columns: new Map(
        after.columns.map((c): [string, ColumnDiff] => [
          nameKey(c.name),
          { status: STATUS.ADDED, changed: {} },
        ]),
      ),
      relations: { removed: [], added: [...after.foreignKeys], changed: [] },
      indexes: { removed: [], added: [...after.indexes] },
      notes: ['table added'],
    }
  }
  if (!before || !after) {
    return undefined
  }

  const renamedNotes = before.renamedFrom ? [`table renamed from ${before.renamedFrom}`] : []
  const columns = diffColumns(before, after)
  const relations = diffRelations(before, after)
  const indexes = diffIndexes(before, after)
  const notes = [...renamedNotes, ...columns.notes, ...relations.notes, ...indexes.notes]
  if (notes.length === 0) {
    return undefined
  }

  return {
    name: after.name,
    status: STATUS.CHANGED,
    columns: columns.diffs,
    relations: relations.diff,
    indexes: indexes.diff,
    ...(before.renamedFrom ? { renamedFrom: before.renamedFrom } : {}),
    notes,
  }
}

const diffColumns = (before: Table, after: Table) => {
  const results = before.columns.flatMap((bc): ColumnResult[] => {
    const key = nameKey(bc.name)
    const ac = after.columns.find((c) => isSameName(c.name, bc.name))
    if (!ac) {
      const diff = { status: STATUS.REMOVED, changed: {} } satisfies ColumnDiff
      return [{ key, diff, note: `column ${bc.name} removed`, isRemoved: true }]
    }

    const { diff, what } = compareColumn(before, bc, after, ac)
    return what.length > 0
      ? [{ key, diff, note: `column ${ac.name}: ${what.join('; ')}`, isRemoved: false }]
      : []
  })
  const added = after.columns.filter(
    (ac) => !before.columns.some((c) => isSameName(c.name, ac.name)),
  )
  const addedDiff = { status: STATUS.ADDED, changed: {} } satisfies ColumnDiff

  // Columns keep the order of the base, then the added ones.
  return {
    diffs: new Map<string, ColumnDiff>([
      ...results.map((r): [string, ColumnDiff] => [r.key, r.diff]),
      ...added.map((c): [string, ColumnDiff] => [nameKey(c.name), addedDiff]),
    ]),
    notes: [
      ...results.filter((r) => !r.isRemoved).map((r) => r.note),
      ...results.filter((r) => r.isRemoved).map((r) => r.note),
      ...added.map((c) => `column ${c.name} added`),
    ],
  }
}

const compareColumn = (before: Table, bc: Column, after: Table, ac: Column) => {
  const isTypeChanged = bc.type !== ac.type
  const isNotNullChanged = bc.notNull !== ac.notNull
  const isDefaultChanged = bc.default !== ac.default
  const beforeKeys = buildKeySignature(before, bc)
  const afterKeys = buildKeySignature(after, ac)
  const areKeysChanged = beforeKeys !== afterKeys
  const what = [
    ...(isTypeChanged ? [`type ${bc.type || EMPTY_MARK} → ${ac.type || EMPTY_MARK}`] : []),
    ...(isNotNullChanged ? [ac.notNull ? 'NULL → NOT NULL' : 'NOT NULL → NULL'] : []),
    ...(isDefaultChanged
      ? [`default ${bc.default ?? EMPTY_MARK} → ${ac.default ?? EMPTY_MARK}`]
      : []),
    ...(areKeysChanged ? [`keys ${beforeKeys || EMPTY_MARK} → ${afterKeys || EMPTY_MARK}`] : []),
  ]
  const diff = {
    status: STATUS.CHANGED,
    changed: {
      ...(isTypeChanged ? { type: true as const } : {}),
      ...(isNotNullChanged ? { notNull: true as const } : {}),
      ...(isDefaultChanged ? { default: true as const } : {}),
      ...(areKeysChanged ? { keys: true as const } : {}),
    },
  } satisfies ColumnDiff

  return { diff, what }
}

/**
 * Pairs each foreign key of the base with a foreign key of the head. Unchanged first.
 * Then the same constraint changed, as far as the schema says it is the same: a named
 * constraint (PostgreSQL) keeps its name, an unnamed one (SQLite) keeps its columns.
 * Either way it must still point at the same table. Anything else is a constraint
 * removed and one added.
 */
const diffRelations = (before: Table, after: Table) => {
  const unchanged = pairForeignKeys(
    before.foreignKeys,
    after.foreignKeys,
    (o, n) => describeLine(before, o) === describeLine(after, n),
  )
  const same = pairForeignKeys(unchanged.removed, unchanged.added, (o, n) => {
    if (!isSameName(o.refTable, n.refTable)) {
      return false
    }
    if (o.name && n.name) {
      return o.name === n.name
    }
    return !o.name && !n.name && joinColumns(o) === joinColumns(n)
  })
  const changed = same.pairs.map(
    (pair): RelationChange => ({
      ...pair,
      what: describeRelationChanges(before, pair.before, after, pair.after),
    }),
  )
  const describeKey = (fk: ForeignKey) => `(${fk.columns.join(', ')}) → ${fk.refTable}`
  const notes = [
    ...changed.map((c) => `foreign key ${describeKey(c.after)}: ${c.what.join('; ')}`),
    ...same.removed.flatMap((old) => {
      const replacement = same.added.find((n) => joinColumns(n) === joinColumns(old))
      return replacement
        ? [`foreign key (${old.columns.join(', ')}): now references ${replacement.refTable}`]
        : [`foreign key ${describeKey(old)} removed`]
    }),
    ...same.added
      .filter((fk) => !same.removed.some((o) => joinColumns(o) === joinColumns(fk)))
      .map((fk) => `foreign key ${describeKey(fk)} added`),
  ]

  return {
    diff: { removed: same.removed, added: same.added, changed },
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
const describeLine = (table: Table, fk: ForeignKey) => {
  const ends = deriveRelationEnds(table, fk)
  const line = [fk.refTable, ends.parent, ends.child, fk.onDelete, fk.onUpdate].join('|')

  return `${nameKey(line)}#${nameKey(`${fk.columns.join(',')}>${fk.refColumns.join(',')}`)}`
}

const joinColumns = (fk: ForeignKey) => fk.columns.map(nameKey).join(',')

/** What changed in a relationship that still connects the same two tables, each as "old → new". */
const describeRelationChanges = (before: Table, old: ForeignKey, after: Table, now: ForeignKey) => {
  const list = (names: readonly string[]) => names.join(', ')
  const areColumnsChanged = nameKey(list(old.columns)) !== nameKey(list(now.columns))
  // When the referencing columns changed, the referenced ones usually changed with them.
  const areRefColumnsChanged =
    !areColumnsChanged && nameKey(list(old.refColumns)) !== nameKey(list(now.refColumns))
  const oldEnds = deriveRelationEnds(before, old)
  const nowEnds = deriveRelationEnds(after, now)

  // The multiplicity of each end: how many parent rows per child row ("to <parent>")
  // and how many child rows per parent row ("from <child>").
  return [
    ...(areColumnsChanged ? [`(${list(old.columns)}) → (${list(now.columns)})`] : []),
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

/** An index is the same on both sides when what it does is the same, whatever its name. */
const diffIndexes = (before: Table, after: Table) => {
  const beforeSignatures = new Set(before.indexes.map((i) => i.signature))
  const afterSignatures = new Set(after.indexes.map((i) => i.signature))
  const removed = before.indexes.filter((i) => !afterSignatures.has(i.signature))
  const added = after.indexes.filter((i) => !beforeSignatures.has(i.signature))

  return {
    diff: { removed, added },
    notes: [
      ...removed.map((i) => `${describeIndex(i)} removed`),
      ...added.map((i) => `${describeIndex(i)} added`),
    ],
  }
}

const diffOthers = (before: readonly OtherObject[], after: readonly OtherObject[]): OthersDiff => {
  const toKey = (o: OtherObject) => nameKey(`${o.kind}|${o.table ?? ''}|${o.name}`)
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
