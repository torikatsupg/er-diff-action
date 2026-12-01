import { loadSchema } from '../src/dialects/index.js';

/** @param {...string} sql */
export function schema(...sql) {
  return loadSchema('sqlite', sql.map((s, i) => ({ name: `${String(i).padStart(3, '0')}.sql`, sql: s })));
}

/** @param {...string} sql */
export function pgSchema(...sql) {
  return loadSchema('postgres', sql.map((s, i) => ({ name: `${String(i).padStart(3, '0')}.sql`, sql: s })));
}
