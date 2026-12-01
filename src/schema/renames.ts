import { DIALECT, RENAME_KIND } from './const.ts'
import { createNameRules } from './name.ts'
import { findPostgresRenames } from './postgres.ts'
import { findSqliteRenames } from './sqlite.ts'
import type {
  ColumnRename,
  Dialect,
  MigrationFile,
  NameRules,
  Rename,
  RenameChains,
  RenameStep,
  Renames,
  Schema,
  Table,
} from './type.ts'

/**
 * Table renames (ALTER TABLE ... RENAME TO) and column renames (ALTER TABLE ...
 * RENAME COLUMN) written in migrations, in order. A table or column renamed
 * twice gives one rename from its first to its last name. `files` are all the
 * migrations of the pull request side, in order, and `touched` names the ones
 * the pull request adds or changes; only those are searched for renames.
 */
export const findRenames = async (
  files: readonly MigrationFile[],
  touched: ReadonlySet<string>,
  dialect: Dialect,
) => {
  const steps =
    dialect === DIALECT.SQLITE
      ? findSqliteRenames(files, touched)
      : await findPostgresRenames(files, touched)
  const names = createNameRules(dialect)
  const chains = steps.reduce<RenameChains>((joined, step) => joinStep(joined, step, names), {
    tables: [],
    columns: [],
  })

  return {
    tables: chains.tables.filter((c) => !names.isSame(c.from, c.to)),
    columns: chains.columns
      .filter((c) => !names.isSame(c.from, c.to))
      .map((c) => ({ table: c.table, from: c.from, to: c.to, isQuoted: c.isQuoted })),
  }
}

/**
 * Keeps the renames that explain the difference between the two schemas: the
 * old name exists only before and the new name only after. A table that is
 * created under a temporary name and renamed into place (the SQLite way of
 * changing a table) is not a rename of any table of the base, and neither is a
 * column renamed in it. Each column rename kept starts from a base column and
 * ends on a name the base does not have, so they can run on the base in any order.
 */
export const filterEffectiveRenames = (renames: Renames, before: Schema, after: Schema) => {
  const names = createNameRules(after.dialect)
  const tables = renames.tables.flatMap((rename): Rename[] => {
    const from = names.findTable(before.tables, rename.from)?.name
    const to = names.findTable(after.tables, rename.to)?.name
    const isExplained =
      from !== undefined &&
      to !== undefined &&
      !names.findTable(after.tables, rename.from) &&
      !names.findTable(before.tables, rename.to)

    return isExplained ? [{ from, to }] : []
  })
  const explained = renames.columns.flatMap((rename): ColumnRename[] => {
    const old = names.findTable(before.tables, rename.table)
    const now = names.findTable(
      after.tables,
      tables.find((t) => names.isSame(t.from, rename.table))?.to ?? rename.table,
    )
    const from = findColumn(old, rename.from, names)
    const to = findColumn(now, rename.to, names)
    const isExplained =
      old !== undefined &&
      from !== undefined &&
      to !== undefined &&
      !findColumn(old, rename.to, names) &&
      !findColumn(now, rename.from, names)

    return isExplained
      ? [{ table: old.name, from: from.name, to: to.name, isQuoted: rename.isQuoted }]
      : []
  })
  // Two renames from or to one name of a table cannot both have happened as written.
  const columns = explained.filter(
    (rename) =>
      !explained.some(
        (other) =>
          other !== rename &&
          names.isSame(other.table, rename.table) &&
          (names.isSame(other.from, rename.from) || names.isSame(other.to, rename.to)),
      ),
  )

  return { tables, columns }
}

const joinStep = (joined: RenameChains, step: RenameStep, names: NameRules): RenameChains => {
  if (step.kind === RENAME_KIND.TABLE) {
    // A rename that starts where another ended extends that chain.
    const chain = joined.tables.find((c) => names.isSame(c.to, step.from))
    const tables = chain
      ? joined.tables.map((c) => (c === chain ? { from: c.from, to: step.to } : c))
      : joined.tables.concat({ from: step.from, to: step.to })

    return {
      tables,
      // Columns renamed earlier follow their table.
      columns: joined.columns.map((c) =>
        names.isSame(c.current, step.from) ? { ...c, current: step.to } : c,
      ),
    }
  }

  const chain = joined.columns.find(
    (c) => names.isSame(c.current, step.table) && names.isSame(c.to, step.from),
  )
  if (chain) {
    return {
      tables: joined.tables,
      // SQLite keeps a name quoted once a rename quoted it, so one quoted step is enough.
      columns: joined.columns.map((c) =>
        c === chain ? { ...c, to: step.to, isQuoted: c.isQuoted || step.isQuoted } : c,
      ),
    }
  }

  // The table as it was named before the renames so far.
  const origin = joined.tables.find((t) => names.isSame(t.to, step.table))?.from ?? step.table

  return {
    tables: joined.tables,
    columns: joined.columns.concat({
      table: origin,
      current: step.table,
      from: step.from,
      to: step.to,
      isQuoted: step.isQuoted,
    }),
  }
}

const findColumn = (table: Table | undefined, name: string, names: NameRules) =>
  table?.columns.find((c) => names.isSame(c.name, name))
