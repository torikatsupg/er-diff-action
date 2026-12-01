import { DIALECT } from './const.ts'
import { loadPostgres } from './postgres.ts'
import { loadSqlite } from './sqlite.ts'
import type { Dialect, MigrationFile } from './type.ts'

const LOADERS = {
  [DIALECT.SQLITE]: loadSqlite,
  [DIALECT.POSTGRES]: loadPostgres,
} as const

/** Throws MigrationError for the file that fails to apply. */
export const loadSchema = async (dialect: Dialect, files: readonly MigrationFile[]) =>
  LOADERS[dialect](files)
