import { loadSchema } from '../src/schema.js';

/** @param {...string} sql */
export function schema(...sql) {
  return loadSchema(sql.map((s, i) => ({ name: `${String(i).padStart(3, '0')}.sql`, sql: s })));
}
