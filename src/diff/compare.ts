import { loadSchema } from '../schema/load.ts'
import { MigrationError } from '../schema/migrationError.ts'
import { filterEffectiveRenames, findRenames } from '../schema/renames.ts'
import type { Dialect, MigrationFile } from '../schema/type.ts'
import { SIDE } from './const.ts'
import { applyRenames, diffSchemas } from './diff.ts'
import { findRisks } from './risk.ts'
import type { MigrationSides, Side } from './type.ts'

/**
 * Applies each side's migrations, matches renamed tables, and diffs the two schemas.
 * A migration that fails to apply is returned with its side, so the caller can report it.
 */
export const compareMigrations = async ({ base, head }: MigrationSides, dialect: Dialect) => {
  const original = await loadSide(SIDE.BASE, base, dialect)
  if ('error' in original) {
    return { failure: original }
  }
  const after = await loadSide(SIDE.PULL_REQUEST, head, dialect)
  if ('error' in after) {
    return { failure: after }
  }
  // Table renames are taken from ALTER TABLE ... RENAME TO in the migrations
  // the pull request adds or changes; anything else is compared by name.
  const touched = head.filter(
    (file) => !base.some((old) => old.name === file.name && old.sql === file.sql),
  )
  const renames = filterEffectiveRenames(
    await findRenames(head, new Set(touched.map((file) => file.name)), dialect),
    original,
    after,
  )
  const before = applyRenames(original, renames)
  const diff = diffSchemas(before, after)

  return {
    failure: null,
    before,
    after,
    diff,
    risks: findRisks(diff, dialect),
  }
}

const loadSide = async (side: Side, files: readonly MigrationFile[], dialect: Dialect) => {
  try {
    return await loadSchema(dialect, files)
  } catch (err) {
    if (!(err instanceof MigrationError)) {
      throw err
    }

    return { side, error: err }
  }
}
