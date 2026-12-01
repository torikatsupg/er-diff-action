import { DIALECT } from './const.ts'
import { loadPostgres } from './postgres.ts'
import { loadSqlite } from './sqlite.ts'
import type { Dialect, MigrationFile } from './type.ts'

/**
 * Each dialect applies migrations to an empty database and returns the schema
 * in the common shape of type.ts. MySQL is planned as another entry here.
 */
const LOADERS = {
  [DIALECT.SQLITE]: loadSqlite,
  [DIALECT.POSTGRES]: loadPostgres,
} as const

/** Throws MigrationError for the file that fails to apply. */
export const loadSchema = async (dialect: Dialect, files: readonly MigrationFile[]) => {
  // The dialect comes from a workflow input, so it may be a name we do not support.
  const load = Object.entries(LOADERS).find(([name]) => name === dialect)?.[1]
  if (!load) {
    throw new Error(
      `Unsupported dialect "${dialect}". Use one of: ${Object.keys(LOADERS).join(', ')}.`,
    )
  }

  return load(files)
}
