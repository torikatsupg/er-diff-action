import { DIALECT } from './const.ts'
import { findTable, isSameName, useDialect } from './name.ts'
import { findPostgresRenames } from './postgres.ts'
import { findSqliteRenames } from './sqlite.ts'
import type { Dialect, MigrationFile, Rename, Schema } from './type.ts'

/**
 * Table renames written in migrations (ALTER TABLE ... RENAME TO ...), in
 * order. A table renamed twice gives one rename from its first to its last
 * name. `files` are all the migrations of the pull request side, in order, and
 * `touched` names the ones the pull request adds or changes; only those are
 * searched for renames.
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
  // Set after the await, since another caller may set its own dialect meanwhile.
  useDialect(dialect)
  const chains = steps.reduce<Rename[]>((joined, step) => {
    // A rename that starts where another ended extends that chain.
    const chain = joined.find((c) => isSameName(c.to, step.from))
    if (!chain) {
      return joined.concat(step)
    }

    return joined.map((c) => (c === chain ? { from: c.from, to: step.to } : c))
  }, [])

  return chains.filter((c) => !isSameName(c.from, c.to))
}

/**
 * Keeps the renames that explain the difference between the two schemas: the
 * old name exists only before and the new name only after. A table that is
 * created under a temporary name and renamed into place (the SQLite way of
 * changing a table) is not a rename of any table of the base.
 */
export const filterEffectiveRenames = (
  renames: readonly Rename[],
  before: Schema,
  after: Schema,
): Rename[] => {
  useDialect(after.dialect)

  return renames.flatMap((rename) => {
    const from = findTable(before.tables, rename.from)?.name
    const to = findTable(after.tables, rename.to)?.name
    const isExplained =
      from !== undefined &&
      to !== undefined &&
      !findTable(after.tables, rename.from) &&
      !findTable(before.tables, rename.to)

    return isExplained ? [{ from, to }] : []
  })
}
