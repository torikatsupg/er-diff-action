import { DIALECT } from './const.ts'
import { findPostgresRenames, loadPostgres } from './postgres.ts'
import { joinRenames } from './renames.ts'
import { loadSqlite } from './sqlite.ts'
import type { Dialect, FindRenames, MigrationFile } from './type.ts'

/**
 * Each loader also gives the rename steps of the migrations named in `touched`.
 * SQLite finds them while the migrations run, and PostgreSQL by parsing them.
 */
const LOADERS = {
  [DIALECT.SQLITE]: loadSqlite,
  [DIALECT.POSTGRES]: async (
    files: readonly MigrationFile[],
    touched: ReadonlySet<string>,
    findRenames?: FindRenames,
  ) => ({
    ...(await loadPostgres(files, findRenames)),
    steps: await findPostgresRenames(files, touched),
  }),
} as const

/** Throws MigrationError for the file that fails to apply. */
export const loadSchema = async (dialect: Dialect, files: readonly MigrationFile[]) =>
  (await LOADERS[dialect](files, new Set())).schema

/**
 * Loads the schema as loadSchema does, and finds the table and column renames
 * (ALTER TABLE ... RENAME TO / RENAME COLUMN) in the migrations named in
 * `touched`, so the migrations run once.
 */
export const loadMigrations = async (
  dialect: Dialect,
  files: readonly MigrationFile[],
  touched: ReadonlySet<string>,
) => {
  const { schema, steps } = await LOADERS[dialect](files, touched)

  return { schema, renames: joinRenames(steps, dialect) }
}

/**
 * Loads the schema as loadSchema does, then runs the column renames that
 * `findRenames` gives for it on the same database, so the database rewrites
 * what uses each column and the migrations run once. `renamed` is the schema
 * read after the renames, and is `schema` when there are none.
 */
export const loadRenamed = async (
  dialect: Dialect,
  files: readonly MigrationFile[],
  findRenames: FindRenames,
) => {
  const { schema, renamed } = await LOADERS[dialect](files, new Set(), findRenames)

  return { schema, renamed }
}
