import { buildSchema, MigrationError, normalizeType } from '../model.js';

const ACTION_CODES = { a: 'NO ACTION', r: 'RESTRICT', c: 'CASCADE', n: 'SET NULL', d: 'SET DEFAULT' };
const SYSTEM_SCHEMAS = "('pg_catalog', 'information_schema', 'pg_toast')";
const QUOTED = String.raw`(?:"(?:[^"]|"")*"|[^\s."]+)`;
const INDEX_NAMES = new RegExp(String.raw`^CREATE (UNIQUE )?INDEX ${QUOTED} ON (?:ONLY )?${QUOTED}(?:\.${QUOTED})? `);

/**
 * Applies migrations, in order, to an empty PostgreSQL database running in
 * this process (PGlite) and reads the schema from information_schema and
 * pg_catalog.
 *
 * @param {{name: string, sql: string}[]} files
 * @returns {Promise<import('../model.js').Schema>}
 */
export async function loadPostgres(files) {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  try {
    await db.waitReady;
    for (const file of files) {
      try {
        await db.exec(file.sql);
      } catch (err) {
        throw new MigrationError(file.name, err.message);
      }
    }
    return await readPostgres(db);
  } finally {
    await db.close();
  }
}

/**
 * @param {{query: (sql: string) => Promise<{rows: any[]}>}} db
 * @returns {Promise<import('../model.js').Schema>}
 */
export async function readPostgres(db) {
  const q = async (sql) => (await db.query(sql)).rows;

  const relations = await q(`
    SELECT t.table_schema AS schema, t.table_name AS name, t.table_type AS type,
           format('%I.%I', t.table_schema, t.table_name)::regclass::oid AS oid
    FROM information_schema.tables t
    WHERE t.table_schema NOT IN ${SYSTEM_SCHEMAS} AND t.table_schema NOT LIKE 'pg\\_temp%'
      AND t.table_type IN ('BASE TABLE', 'VIEW')`);
  const display = (schema, name) => (schema === 'public' ? name : `${schema}.${name}`);
  /** @type {Map<number, {name: string, columns: any[], foreignKeys: any[], indexes: any[], attnames: Map<number, string>}>} */
  const tables = new Map();
  /** @type {import('../model.js').OtherObject[]} */
  const others = [];

  for (const r of relations) {
    if (r.type === 'BASE TABLE') {
      tables.set(Number(r.oid), { name: display(r.schema, r.name), columns: [], foreignKeys: [], indexes: [], attnames: new Map() });
    }
  }
  for (const r of await q(`
    SELECT n.nspname AS schema, c.relname AS name, c.relkind AS kind, pg_get_viewdef(c.oid) AS def
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('v', 'm') AND n.nspname NOT IN ${SYSTEM_SCHEMAS}`)) {
    others.push({
      kind: r.kind === 'm' ? 'materialized view' : 'view',
      name: display(r.schema, r.name),
      table: null,
      definition: String(r.def ?? '').replace(/\s+/g, ' ').trim(),
    });
  }
  if (tables.size === 0) return buildSchema('postgres', [], others);
  const oids = `(${[...tables.keys()].join(',')})`;

  for (const r of await q(`
    SELECT a.attrelid AS oid, a.attnum AS num, a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type,
           a.attnotnull AS notnull, a.attgenerated AS generated, pg_get_expr(d.adbin, d.adrelid) AS def
    FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    WHERE a.attrelid IN ${oids} AND a.attnum > 0 AND NOT a.attisdropped
    ORDER BY a.attrelid, a.attnum`)) {
    const t = tables.get(Number(r.oid));
    t.attnames.set(Number(r.num), String(r.name));
    if (r.generated) {
      others.push({ kind: 'generated column', name: `${t.name}.${r.name}`, table: t.name, definition: String(r.def ?? '') });
      continue;
    }
    t.columns.push({
      name: String(r.name),
      type: normalizeType(r.type),
      notNull: Boolean(r.notnull),
      pk: 0,
      default: r.def == null ? null : String(r.def),
    });
  }

  const constraints = await q(`
    SELECT c.conrelid AS oid, c.conname AS name, c.contype AS type, c.conkey AS key,
           c.confrelid AS ref, c.confkey AS refkey, c.confdeltype AS ondelete, c.confupdtype AS onupdate,
           pg_get_constraintdef(c.oid) AS def
    FROM pg_constraint c
    WHERE c.conrelid IN ${oids}
    ORDER BY c.conrelid, c.conname`);
  const allTables = new Map(tables);
  // Foreign keys may point at tables outside the user's schemas only in odd setups; name them anyway.
  const refOids = [...new Set(constraints.filter((c) => c.type === 'f').map((c) => Number(c.ref)))].filter((o) => !allTables.has(o));
  /** @type {Map<number, {name: string, attnames: Map<number, string>}>} */
  const extra = new Map();
  if (refOids.length > 0) {
    for (const r of await q(`
      SELECT c.oid, n.nspname AS schema, c.relname AS name, a.attnum AS num, a.attname AS att
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0
      WHERE c.oid IN (${refOids.join(',')})`)) {
      const e = extra.get(Number(r.oid)) ?? { name: display(r.schema, r.name), attnames: new Map() };
      e.attnames.set(Number(r.num), String(r.att));
      extra.set(Number(r.oid), e);
    }
  }
  const lookup = (oid) => allTables.get(oid) ?? extra.get(oid);

  for (const c of constraints) {
    const t = tables.get(Number(c.oid));
    const cols = toArray(c.key).map((n) => t.attnames.get(n));
    if (c.type === 'p') {
      cols.forEach((name, i) => {
        const col = t.columns.find((x) => x.name === name);
        if (col) col.pk = i + 1;
      });
    } else if (c.type === 'f') {
      const parent = lookup(Number(c.ref));
      t.foreignKeys.push({
        name: String(c.name),
        columns: cols,
        refTable: parent?.name ?? String(c.ref),
        refColumns: toArray(c.refkey).map((n) => parent?.attnames.get(n) ?? String(n)),
        onDelete: ACTION_CODES[c.ondelete] ?? 'NO ACTION',
        onUpdate: ACTION_CODES[c.onupdate] ?? 'NO ACTION',
      });
    } else if (c.type === 'c') {
      others.push({ kind: 'check constraint', name: `${t.name}: ${c.name}`, table: t.name, definition: String(c.def) });
    }
  }

  for (const r of await q(`
    SELECT i.indrelid AS oid, ic.relname AS name, i.indkey::int2[] AS key, i.indisunique AS uniq,
           i.indpred IS NOT NULL AS partial, pg_get_indexdef(i.indexrelid) AS def
    FROM pg_index i JOIN pg_class ic ON ic.oid = i.indexrelid
    WHERE i.indrelid IN ${oids} AND NOT i.indisprimary
    ORDER BY ic.relname`)) {
    const t = tables.get(Number(r.oid));
    const key = toArray(r.key);
    const expression = key.some((n) => n === 0);
    const def = String(r.def);
    const parts = indexParts(def);
    t.indexes.push({
      name: String(r.name),
      columns: expression ? null : key.map((n) => t.attnames.get(n)),
      unique: Boolean(r.uniq),
      partial: Boolean(r.partial),
      definition: def,
      keys: parts.keys,
      where: parts.where,
      // pg_get_indexdef without the index and table names: the method, key
      // order, collation, INCLUDE and WHERE all count; the names do not.
      signature: def.replace(INDEX_NAMES, 'CREATE $1INDEX ON '),
    });
  }

  for (const r of await q(`
    SELECT t.tgrelid AS oid, t.tgname AS name, pg_get_triggerdef(t.oid) AS def
    FROM pg_trigger t WHERE t.tgrelid IN ${oids} AND NOT t.tgisinternal`)) {
    const t = tables.get(Number(r.oid));
    others.push({ kind: 'trigger', name: `${t.name}: ${r.name}`, table: t.name, definition: String(r.def) });
  }

  return buildSchema(
    'postgres',
    [...tables.values()].map(({ attnames, ...t }) => t),
    others,
  );
}

/** PostgreSQL arrays may arrive as arrays or as "{1,2}" strings. */
function toArray(value) {
  if (value == null) return [];
  if (Array.isArray(value)) return value.map(Number);
  return String(value)
    .replace(/[{}]/g, '')
    .split(/[,\s]+/)
    .filter(Boolean)
    .map(Number);
}

/**
 * The key list (inside the parentheses after USING method) and the WHERE
 * clause of an index definition from pg_get_indexdef.
 * @param {string} def
 * @returns {{keys: string, where: string|null}}
 */
export function indexParts(def) {
  const using = def.search(/ USING \w+ \(/);
  const open = def.indexOf('(', using < 0 ? 0 : using);
  let depth = 0;
  let close = open;
  for (let i = open; i < def.length; i++) {
    if (def[i] === '(') depth++;
    if (def[i] === ')' && --depth === 0) {
      close = i;
      break;
    }
  }
  const where = def.slice(close + 1).match(/ WHERE \(?([\s\S]*?)\)?$/);
  return { keys: def.slice(open + 1, close), where: where ? where[1] : null };
}
