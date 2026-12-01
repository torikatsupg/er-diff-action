import { loadMigrations, loadRenamed, loadSchema } from '../schema/load.ts'
import { MigrationError } from '../schema/migrationError.ts'
import { filterEffectiveRenames } from '../schema/renames.ts'
import type { Dialect } from '../schema/type.ts'
import { COMPARISON, SIDE, SIDE_LOAD } from './const.ts'
import { applyRenames, diffSchemas } from './diff.ts'
import { findRisks } from './risk.ts'
import type { MigrationSides, Side } from './type.ts'

/**
 * Applies each side's migrations, matches renamed tables and columns, and diffs the two schemas.
 * A migration that fails to apply is returned with its side, so the caller can report it.
 */
export const compareMigrations = async (sides: MigrationSides, dialect: Dialect) => {
  // Table and column renames are taken from ALTER TABLE ... RENAME TO / RENAME COLUMN
  // in the migrations the pull request adds or changes; anything else is compared by name.
  const touched = sides.head.filter(
    (file) => !sides.base.some((old) => old.name === file.name && old.sql === file.sql),
  )
  // The pull request side loads first, so its column renames can run on the base
  // database right after the base migrations, and those migrations run once.
  const head = await loadSide(SIDE.PULL_REQUEST, () =>
    loadMigrations(dialect, sides.head, new Set(touched.map((file) => file.name))),
  )
  if (head.kind === SIDE_LOAD.FAILED) {
    // A failing base is reported over the pull request, whose migrations build on it.
    const base = await loadSide(SIDE.BASE, () => loadSchema(dialect, sides.base))

    return base.kind === SIDE_LOAD.FAILED ? base.failure : head.failure
  }

  // The database renames the columns of the base itself, rewriting the keys,
  // foreign keys and indexes that use them.
  const base = await loadSide(SIDE.BASE, () =>
    loadRenamed(
      dialect,
      sides.base,
      (schema) => filterEffectiveRenames(head.renames, schema, head.schema).columns,
    ),
  )
  if (base.kind === SIDE_LOAD.FAILED) {
    return base.failure
  }

  const renames = filterEffectiveRenames(head.renames, base.schema, head.schema)
  const before = applyRenames(base.renamed, renames)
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

const loadSide = async <T extends object>(side: Side, load: () => Promise<T>) => {
  try {
    return {
      kind: SIDE_LOAD.LOADED,
      ...(await load()),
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
