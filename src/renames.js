import { eqName, findTable, useDialect } from './model.js';

/**
 * Splits SQL into statements, leaving out comments and keeping string
 * literals and quoted identifiers intact. Dollar-quoted bodies (PostgreSQL
 * functions) are skipped as a whole.
 *
 * @param {string} sql
 * @returns {string[]}
 */
export function statements(sql) {
  const out = [];
  let cur = '';
  let i = 0;
  const n = sql.length;
  while (i < n) {
    const ch = sql[i];
    if (ch === '-' && sql[i + 1] === '-') {
      const end = sql.indexOf('\n', i);
      i = end < 0 ? n : end + 1;
      cur += ' ';
    } else if (ch === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end < 0 ? n : end + 2;
      cur += ' ';
    } else if (ch === "'" || ch === '"' || ch === '`') {
      const start = i;
      i += 1;
      while (i < n) {
        if (sql[i] === ch && sql[i + 1] === ch) i += 2;
        else if (sql[i] === ch) {
          i += 1;
          break;
        } else i += 1;
      }
      cur += sql.slice(start, i);
    } else if (ch === '[') {
      const end = sql.indexOf(']', i);
      const stop = end < 0 ? n : end + 1;
      cur += sql.slice(i, stop);
      i = stop;
    } else if (ch === '$' && /^\$[A-Za-z_]*\$/.test(sql.slice(i))) {
      const tag = sql.slice(i).match(/^\$[A-Za-z_]*\$/)[0];
      const end = sql.indexOf(tag, i + tag.length);
      i = end < 0 ? n : end + tag.length;
      cur += ' ';
    } else if (ch === ';') {
      if (cur.trim()) out.push(cur.trim());
      cur = '';
      i += 1;
    } else {
      cur += ch;
      i += 1;
    }
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

const IDENT = String.raw`(?:"(?:[^"]|"")+"|\x60(?:[^\x60]|\x60\x60)+\x60|\[[^\]]+\]|[A-Za-z_][A-Za-z0-9_$]*)`;
const NAME = String.raw`(${IDENT}(?:\s*\.\s*${IDENT})?)`;
const RENAME_TABLE = new RegExp(
  String.raw`^ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?${NAME}\s+RENAME\s+TO\s+${NAME}\s*$`,
  'i',
);

/**
 * Reads an identifier as the database would: quotes removed; unquoted names
 * folded to lower case for PostgreSQL. The public schema is dropped, as in
 * the schema readers.
 *
 * @param {string} raw
 * @param {string} dialect
 */
export function identifier(raw, dialect) {
  const parts = raw.split(/\s*\.\s*(?=(?:[^"]*"[^"]*")*[^"]*$)/).map((p) => {
    if (/^".*"$/.test(p)) return p.slice(1, -1).replace(/""/g, '"');
    if (/^`.*`$/.test(p)) return p.slice(1, -1).replace(/``/g, '`');
    if (/^\[.*\]$/.test(p)) return p.slice(1, -1);
    return dialect === 'postgres' ? p.toLowerCase() : p;
  });
  if (parts.length === 2 && (parts[0] === 'public' || parts[0] === 'main')) return parts[1];
  return parts.join('.');
}

/**
 * Table renames written in migrations (ALTER TABLE ... RENAME TO ...), in
 * order. A table renamed twice gives one rename from its first to its last
 * name.
 *
 * @param {{name: string, sql: string}[]} files  The migrations the pull request adds or changes.
 * @param {string} dialect
 * @returns {{from: string, to: string}[]}
 */
export function findRenames(files, dialect) {
  useDialect(dialect);
  /** @type {{from: string, to: string}[]} */
  const chains = [];
  for (const file of files) {
    for (const stmt of statements(file.sql)) {
      const m = stmt.replace(/\s+/g, ' ').match(RENAME_TABLE);
      if (!m) continue;
      const from = identifier(m[1], dialect);
      let to = identifier(m[2], dialect);
      // PostgreSQL's new name stays in the old table's schema.
      if (dialect === 'postgres' && from.includes('.') && !to.includes('.')) to = `${from.split('.')[0]}.${to}`;
      const chain = chains.find((c) => eqName(c.to, from));
      if (chain) chain.to = to;
      else chains.push({ from, to });
    }
  }
  return chains.filter((c) => !eqName(c.from, c.to));
}

/**
 * Keeps the renames that explain the difference between the two schemas: the
 * old name exists only before and the new name only after. A table that is
 * created under a temporary name and renamed into place (the SQLite way of
 * changing a table) is not a rename of any table of the base.
 *
 * @param {{from: string, to: string}[]} renames
 * @param {import('./model.js').Schema} before
 * @param {import('./model.js').Schema} after
 */
export function effectiveRenames(renames, before, after) {
  useDialect(after.dialect);
  return renames
    .map((r) => ({ from: findTable(before.tables, r.from)?.name, to: findTable(after.tables, r.to)?.name }))
    .filter((r) => r.from && r.to && !findTable(after.tables, r.from) && !findTable(before.tables, r.to));
}
