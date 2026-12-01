import { DIALECT } from './const.ts'
import { findPostgresRenames, loadPostgres } from './postgres.ts'
import { joinRenames } from './renames.ts'
import { loadSqlite } from './sqlite.ts'
import type { ColumnRename, Dialect, MigrationFile } from './type.ts'

/**
 * Each loader also gives the rename steps of the migrations named in `touched`.
 * SQLite finds them while the migrations run, and PostgreSQL by parsing them.
 */
const LOADERS = {
  [DIALECT.SQLITE]: loadSqlite,
  [DIALECT.POSTGRES]: async (
    files: readonly MigrationFile[],
    renames: readonly ColumnRename[],
    touched: ReadonlySet<string>,
  ) => ({
    schema: await loadPostgres(files, renames),
    steps: await findPostgresRenames(files, touched),
  }),
} as const

/**
 * Throws MigrationError for the file that fails to apply. `renames` are column
 * renames run after the migrations, so the database rewrites what uses them.
 */
export const loadSchema = async (
  dialect: Dialect,
  files: readonly MigrationFile[],
  renames: readonly ColumnRename[] = [],
) => (await LOADERS[dialect](files, renames, new Set())).schema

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
  const { schema, steps } = await LOADERS[dialect](files, [], touched)

  return { schema, renames: joinRenames(steps, dialect) }
}
