import { loadPostgres } from './postgres.js';
import { loadSqlite } from './sqlite.js';

/**
 * Each dialect applies migrations to an empty database and returns the schema
 * in the common shape of src/model.js. MySQL is planned as another entry here.
 *
 * @type {Record<string, (files: {name: string, sql: string}[]) => Promise<import('../model.js').Schema>>}
 */
export const DIALECTS = {
  sqlite: loadSqlite,
  postgres: loadPostgres,
};

/**
 * @param {string} dialect
 * @param {{name: string, sql: string}[]} files
 */
export async function loadSchema(dialect, files) {
  const load = DIALECTS[dialect];
  if (!load) throw new Error(`Unsupported dialect "${dialect}". Use one of: ${Object.keys(DIALECTS).join(', ')}.`);
  return load(files);
}
