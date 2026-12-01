import { DIALECT } from './const.ts'
import { loadPostgres } from './postgres.ts'
import { loadSqlite } from './sqlite.ts'
import type { ColumnRename, Dialect, MigrationFile } from './type.ts'

const LOADERS = {
  [DIALECT.SQLITE]: loadSqlite,
  [DIALECT.POSTGRES]: loadPostgres,
} as const

/**
 * Throws MigrationError for the file that fails to apply. `renames` are column
 * renames run after the migrations, so the database rewrites what uses them.
 */
export const loadSchema = async (
  dialect: Dialect,
  files: readonly MigrationFile[],
  renames: readonly ColumnRename[] = [],
) => LOADERS[dialect](files, renames)
