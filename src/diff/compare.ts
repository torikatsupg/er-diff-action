import { loadMigrations, loadSchema } from '../schema/load.ts'
import { MigrationError } from '../schema/migrationError.ts'
import { filterEffectiveRenames } from '../schema/renames.ts'
import type { Dialect, MigrationFile } from '../schema/type.ts'
import { COMPARISON, SIDE, SIDE_LOAD } from './const.ts'
import { applyRenames, diffSchemas } from './diff.ts'
import { findRisks } from './risk.ts'
import type { MigrationSides, Side } from './type.ts'

/**
 * Applies each side's migrations, matches renamed tables and columns, and diffs the two schemas.
 * A migration that fails to apply is returned with its side, so the caller can report it.
 */
export const compareMigrations = async (sides: MigrationSides, dialect: Dialect) => {
  const base = await loadSide(SIDE.BASE, sides.base, new Set(), dialect)
  if (base.kind === SIDE_LOAD.FAILED) {
    return base.failure
  }

  // Table and column renames are taken from ALTER TABLE ... RENAME TO / RENAME COLUMN
  // in the migrations the pull request adds or changes; anything else is compared by name.
  const touched = sides.head.filter(
    (file) => !sides.base.some((old) => old.name === file.name && old.sql === file.sql),
  )
  const head = await loadSide(
    SIDE.PULL_REQUEST,
    sides.head,
    new Set(touched.map((file) => file.name)),
    dialect,
  )
  if (head.kind === SIDE_LOAD.FAILED) {
    return head.failure
  }

  const renames = filterEffectiveRenames(head.renames, base.schema, head.schema)
  // The database renames the columns of the base itself, rewriting the keys,
  // foreign keys and indexes that use them. The base already loaded once, so it loads again.
  const renamed =
    renames.columns.length === 0
      ? base.schema
      : await loadSchema(dialect, sides.base, renames.columns)
  const before = applyRenames(renamed, renames)
  const after = head.schema
  const diff = diffSchemas(before, after)

  return {
    kind: COMPARISON.COMPARED,
    before,
    after,
    diff,
    risks: findRisks(diff, dialect),
  }
}

const loadSide = async (
  side: Side,
  files: readonly MigrationFile[],
  touched: ReadonlySet<string>,
  dialect: Dialect,
) => {
  try {
    return {
      kind: SIDE_LOAD.LOADED,
      ...(await loadMigrations(dialect, files, touched)),
    }
  } catch (err) {
    if (!(err instanceof MigrationError)) {
      throw err
    }

    return {
      kind: SIDE_LOAD.FAILED,
      failure: {
        kind: COMPARISON.FAILED,
        side,
        error: err,
      },
    }
  }
}
