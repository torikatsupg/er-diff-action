import type { PGlite } from '@electric-sql/pglite'
import type { Node } from 'libpg-query'
import { always } from '../utils/function.ts'
import {
  ACTION,
  DIALECT,
  OTHER_KIND,
  PG_ACTION_CODE,
  PG_CONCURRENT_FLAG,
  PG_CONSTRAINT_TYPE,
  PG_EXPRESSION_ATTNUM,
  PG_INDEX_NAMES,
  PG_INDEX_USING,
  PG_INDEX_WHERE,
  PG_OBJECT_TYPE,
  PG_OUTSIDE_TRANSACTION,
  PG_RELATION_TYPE,
  PG_RELKIND,
  PG_SCHEMA,
  PG_SYSTEM_SCHEMAS,
  QUALIFIED_SEPARATOR,
  RENAME_KIND,
  SQL_CHAR,
} from './const.ts'
import { MigrationError } from './migrationError.ts'
import { startEmptyPglite } from './pglite.ts'
import { buildSchema, normalizeType } from './schema.ts'
import { collapseWhitespace, matchParen } from './sql.ts'
import type {
  Action,
  ColumnRename,
  FindRenames,
  IndexParts,
  MigrationFile,
  OtherObject,
  PgAttributeRow,
  PgCatalog,
  PgConstraintRow,
  PgIndexRow,
  PgReferencedRow,
  PgRelation,
  PgRelationRow,
  PgStatementRow,
  PgTriggerRow,
  PgViewRow,
  RawTable,
  RenameStep,
} from './type.ts'

/**
 * The column renames that `findRenames` gives for `schema` run on the same
 * database after the migrations, so PostgreSQL rewrites the keys, foreign keys
 * and indexes that use the columns (applyRenames), and `renamed` is the schema
 * read after them.
 */
export const loadPostgres = async (
  files: readonly MigrationFile[],
  findRenames: FindRenames = always([]),
) => {
  const db = await startEmptyPglite()

  try {
    for (const file of files) {
      try {
        for (const batch of await splitBatches(file.sql)) {
          await db.exec(batch)
        }
      } catch (err) {
        throw new MigrationError(file.name, err instanceof Error ? err.message : String(err))
      }
    }

    const schema = await readPostgres(db)
    const renames = findRenames(schema)
    for (const rename of renames) {
      await renameColumn(db, rename)
    }

    return { schema, renamed: renames.length === 0 ? schema : await readPostgres(db) }
  } finally {
    await db.close()
  }
}

/**
 * Table and column renames (ALTER TABLE ... RENAME TO / RENAME COLUMN) in the
 * migrations named in `touched`, in order.
 */
export const findPostgresRenames = async (
  files: readonly MigrationFile[],
  touched: ReadonlySet<string>,
) => {
  const statements = await Promise.all(
    files
      .filter((file) => touched.has(file.name))
      .map(async (file) => (await parseStatements(file.sql)) ?? []),
  )

  return statements.flat().flatMap(({ stmt }) => readRename(stmt))
}

/**
 * The table is found by its display name, and format() quotes every name, so
 * no name reaches the SQL text unquoted. A rename that PostgreSQL refuses on
 * the base (an inherited column, for example) is left out: the column then
 * stays a removed and an added one.
 */
const renameColumn = async (db: PGlite, rename: ColumnRename) => {
  const [statement] = await queryRows<PgStatementRow>(
    db,
    `
    SELECT format('ALTER TABLE %I.%I RENAME COLUMN %I TO %I', n.nspname, c.relname, $2::text, $3::text) AS sql
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r', 'p') AND n.nspname NOT IN ${PG_SYSTEM_SCHEMAS}
      AND CASE WHEN n.nspname = '${PG_SCHEMA.PUBLIC}' THEN c.relname ELSE n.nspname || '${QUALIFIED_SEPARATOR}' || c.relname END = $1`,
    [rename.table, rename.from, rename.to],
  )

  if (!statement) {
    return
  }

  try {
    await db.exec(statement.sql)
  } catch {
    // The base keeps the old name; see above.
  }
}

/**
 * A multi-statement exec runs as one transaction block, so statements that
 * cannot run inside one run on their own.
 */
const splitBatches = async (sql: string) => {
  const statements = await parseStatements(sql)
  if (statements === null) {
    return [sql]
  }

  // stmt_location and stmt_len count UTF-8 bytes, and a stmt_len of 0 runs to the end of the text.
  const bytes = Buffer.from(sql)
  const cuts = statements
    .filter(({ stmt }) => mustRunAlone(stmt))
    .flatMap(({ stmt_location: start = 0, stmt_len: length = 0 }) => [
      start,
      length > 0 ? start + length : bytes.length,
    ])
  const bounds = [0, ...cuts, bytes.length]

  return bounds.slice(0, -1).map((start, i) => bytes.subarray(start, bounds[i + 1]).toString())
}

/**
 * The statements of a migration as PostgreSQL's own parser (libpg-query) reads
 * them; null when it does not parse, so that PGlite runs it and reports the error.
 */
const parseStatements = async (sql: string) => {
  // Loaded on demand so a SQLite run does not pay for compiling libpg-query.
  const { loadModule, parse } = await import('libpg-query')
  // Loaded before the try, so a WebAssembly that fails to load is not taken for SQL that does not parse.
  await loadModule()

  try {
    return (await parse(sql)).stmts ?? []
  } catch {
    return null
  }
}

const mustRunAlone = (stmt: Node | undefined) =>
  stmt !== undefined && (PG_OUTSIDE_TRANSACTION.some((type) => type in stmt) || isConcurrent(stmt))

/**
 * CONCURRENTLY sets `concurrent` on the node it applies to, which may sit deep
 * in the statement (ALTER TABLE ... DETACH PARTITION ... CONCURRENTLY).
 */
const isConcurrent = (node: unknown): boolean =>
  typeof node === 'object' &&
  node !== null &&
  Object.entries(node).some(
    ([key, value]) => (key === PG_CONCURRENT_FLAG && Boolean(value)) || isConcurrent(value),
  )

const readPostgres = async (db: PGlite) => {
  const relations = await queryRows<PgRelationRow>(
    db,
    `
    SELECT t.table_schema AS schema, t.table_name AS name, t.table_type AS type,
           format('%I.%I', t.table_schema, t.table_name)::regclass::oid AS oid
    FROM information_schema.tables t
    WHERE t.table_schema NOT IN ${PG_SYSTEM_SCHEMAS} AND t.table_schema NOT LIKE 'pg\\_temp%'
      AND t.table_type IN ('BASE TABLE', 'VIEW')`,
  )
  const views = await readViews(db)
  const tableRelations = relations.filter((r) => r.type === PG_RELATION_TYPE.BASE_TABLE)
  if (tableRelations.length === 0) {
    return buildSchema(DIALECT.POSTGRES, [], views)
  }

  const oids = `(${tableRelations.map((r) => r.oid).join(',')})`
  const attributesByOid = groupByOid(await readAttributes(db, oids))
  const constraints = await readConstraints(db, oids)
  const relationsByOid = new Map(
    tableRelations.map((r): [number, PgRelation] => [
      r.oid,
      {
        name: toDisplayName(r),
        attnames: toAttributeNames(attributesByOid.get(r.oid) ?? []),
      },
    ]),
  )
  const catalog = {
    relations: relationsByOid,
    parents: new Map([
      ...(await readReferencedRelations(db, constraints, relationsByOid)),
      ...relationsByOid,
    ]),
    attributesByOid,
    constraintsByOid: groupByOid(constraints),
    indexesByOid: groupByOid(await readIndexes(db, oids)),
    triggersByOid: groupByOid(await readTriggers(db, oids)),
  } satisfies PgCatalog
  const readings = [...relationsByOid].map(([oid, relation]) => readTable(catalog, oid, relation))

  return buildSchema(
    DIALECT.POSTGRES,
    readings.map((reading) => reading.table),
    [...views, ...readings.flatMap((reading) => reading.others)],
  )
}

/**
 * Rows of every table, grouped once rather than filtered for each table, which
 * grows with the square of the table count. Each group keeps the query's order.
 */
const groupByOid = <T extends { oid: number }>(rows: readonly T[]) =>
  Map.groupBy(rows, (row) => row.oid)

const queryRows = async <T extends Record<string, unknown>>(
  db: PGlite,
  sql: string,
  params: readonly unknown[] = [],
) => (await db.query<T>(sql, [...params])).rows

const readViews = async (db: PGlite) => {
  const rows = await queryRows<PgViewRow>(
    db,
    `
    SELECT n.nspname AS schema, c.relname AS name, c.relkind AS kind, pg_get_viewdef(c.oid) AS def
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('v', 'm') AND n.nspname NOT IN ${PG_SYSTEM_SCHEMAS}`,
  )

  return rows.map(
    (r): OtherObject => ({
      kind:
        r.kind === PG_RELKIND.MATERIALIZED_VIEW ? OTHER_KIND.MATERIALIZED_VIEW : OTHER_KIND.VIEW,
      name: toDisplayName(r),
      table: null,
      definition: collapseWhitespace(r.def ?? ''),
    }),
  )
}

const readAttributes = (db: PGlite, oids: string) =>
  queryRows<PgAttributeRow>(
    db,
    `
    SELECT a.attrelid AS oid, a.attnum AS num, a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type,
           a.attnotnull AS notnull, a.attgenerated AS generated, pg_get_expr(d.adbin, d.adrelid) AS def
    FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    WHERE a.attrelid IN ${oids} AND a.attnum > 0 AND NOT a.attisdropped
    ORDER BY a.attrelid, a.attnum`,
  )

const readConstraints = (db: PGlite, oids: string) =>
  queryRows<PgConstraintRow>(
    db,
    `
    SELECT c.conrelid AS oid, c.conname AS name, c.contype AS type, c.conkey AS key,
           c.confrelid AS ref, c.confkey AS refkey, c.confdeltype AS ondelete, c.confupdtype AS onupdate,
           pg_get_constraintdef(c.oid) AS def
    FROM pg_constraint c
    WHERE c.conrelid IN ${oids}
    ORDER BY c.conrelid, c.conname`,
  )

const readIndexes = (db: PGlite, oids: string) =>
  queryRows<PgIndexRow>(
    db,
    `
    SELECT i.indrelid AS oid, ic.relname AS name, i.indkey::int2[] AS key, i.indnkeyatts AS "keyCount", i.indisunique AS uniq,
           i.indpred IS NOT NULL AS partial, pg_get_indexdef(i.indexrelid) AS def
    FROM pg_index i JOIN pg_class ic ON ic.oid = i.indexrelid
    WHERE i.indrelid IN ${oids} AND NOT i.indisprimary
    ORDER BY ic.relname`,
  )

const readTriggers = (db: PGlite, oids: string) =>
  queryRows<PgTriggerRow>(
    db,
    `
    SELECT t.tgrelid AS oid, t.tgname AS name, pg_get_triggerdef(t.oid) AS def
    FROM pg_trigger t WHERE t.tgrelid IN ${oids} AND NOT t.tgisinternal`,
  )

/**
 * Foreign keys may point at tables outside the user's schemas only in odd
 * setups; name them anyway.
 */
const readReferencedRelations = async (
  db: PGlite,
  constraints: readonly PgConstraintRow[],
  known: ReadonlyMap<number, PgRelation>,
) => {
  const oids = [...new Set(constraints.filter((c) => isForeignKey(c)).map((c) => c.ref))].filter(
    (oid) => !known.has(oid),
  )
  if (oids.length === 0) {
    return new Map<number, PgRelation>()
  }

  const rows = await queryRows<PgReferencedRow>(
    db,
    `
      SELECT c.oid, n.nspname AS schema, c.relname AS name, a.attnum AS num, a.attname AS att
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0
      WHERE c.oid IN (${oids.join(',')})`,
  )

  return new Map(
    oids.flatMap((oid): [number, PgRelation][] => {
      const own = rows.filter((r) => r.oid === oid)
      const [first] = own

      return first
        ? [[oid, { name: toDisplayName(first), attnames: new Map(own.map((r) => [r.num, r.att])) }]]
        : []
    }),
  )
}

const readTable = (catalog: PgCatalog, oid: number, relation: PgRelation) => {
  const ownConstraints = catalog.constraintsByOid.get(oid) ?? []
  const primaryKey = ownConstraints
    .filter((c) => c.type === PG_CONSTRAINT_TYPE.PRIMARY_KEY)
    .flatMap((c) => toAttributeList(c.key, relation.attnames))
  const ownAttributes = catalog.attributesByOid.get(oid) ?? []
  const table = {
    name: relation.name,
    columns: ownAttributes
      .filter((a) => !isGenerated(a))
      .map((a) => ({
        name: a.name,
        type: normalizeType(a.type),
        notNull: a.notnull,
        pk: primaryKey.indexOf(a.name) + 1,
        default: a.def,
      })),
    foreignKeys: ownConstraints
      .filter((c) => isForeignKey(c))
      .map((c) => {
        const parent = catalog.parents.get(c.ref)

        return {
          name: c.name,
          columns: toAttributeList(c.key, relation.attnames),
          refTable: parent?.name ?? String(c.ref),
          refColumns: toAttributeList(c.refkey, parent?.attnames),
          onDelete: toAction(c.ondelete),
          onUpdate: toAction(c.onupdate),
        }
      }),
    indexes: (catalog.indexesByOid.get(oid) ?? []).map((idx) => {
      const key = toNumbers(idx.key).slice(0, idx.keyCount)
      const parts = parseIndexParts(idx.def)

      return {
        name: idx.name,
        columns: key.includes(PG_EXPRESSION_ATTNUM)
          ? null
          : toAttributeList(key, relation.attnames),
        unique: idx.uniq,
        partial: idx.partial,
        definition: idx.def,
        keys: parts.keys,
        where: parts.where,
        signature: idx.def.replace(PG_INDEX_NAMES, 'CREATE $1INDEX ON '),
      }
    }),
  } satisfies RawTable
  const others = [
    ...ownAttributes
      .filter((a) => isGenerated(a))
      .map(
        (a): OtherObject => ({
          kind: OTHER_KIND.GENERATED_COLUMN,
          name: `${relation.name}.${a.name}`,
          table: relation.name,
          definition: a.def ?? '',
        }),
      ),
    ...ownConstraints
      .filter((c) => c.type === PG_CONSTRAINT_TYPE.CHECK)
      .map(
        (c): OtherObject => ({
          kind: OTHER_KIND.CHECK,
          name: `${relation.name}: ${c.name}`,
          table: relation.name,
          definition: c.def,
        }),
      ),
    ...(catalog.triggersByOid.get(oid) ?? []).map(
      (t): OtherObject => ({
        kind: OTHER_KIND.TRIGGER,
        name: `${relation.name}: ${t.name}`,
        table: relation.name,
        definition: t.def,
      }),
    ),
  ]

  return { table, others }
}

const isForeignKey = (constraint: PgConstraintRow) =>
  constraint.type === PG_CONSTRAINT_TYPE.FOREIGN_KEY

const isGenerated = (attribute: PgAttributeRow) => Boolean(attribute.generated)

/** Tables outside the public schema are shown with their schema. */
const toDisplayName = (relation: { schema: string; name: string }) =>
  relation.schema === PG_SCHEMA.PUBLIC
    ? relation.name
    : `${relation.schema}${QUALIFIED_SEPARATOR}${relation.name}`

const toAttributeNames = (attributes: readonly PgAttributeRow[]) =>
  new Map(attributes.map((a): [number, string] => [a.num, a.name]))

/** Attribute numbers to names; a number with no known name stays as it is. */
const toAttributeList = (value: unknown, attnames: ReadonlyMap<number, string> | undefined) =>
  toNumbers(value).map((n) => attnames?.get(n) ?? String(n))

const toAction = (code: string): Action =>
  Object.hasOwn(PG_ACTION_CODE, code)
    ? PG_ACTION_CODE[code as keyof typeof PG_ACTION_CODE]
    : ACTION.NO_ACTION

/** PostgreSQL arrays may arrive as arrays or as "{1,2}" strings. */
const toNumbers = (value: unknown) => {
  if (value === null || value === undefined) {
    return []
  }
  if (Array.isArray(value)) {
    return value.map(Number)
  }

  return String(value)
    .replace(/[{}]/g, '')
    .split(/[,\s]+/)
    .filter(Boolean)
    .map(Number)
}

const parseIndexParts = (def: string): IndexParts => {
  const using = def.search(PG_INDEX_USING)
  const open = def.indexOf(SQL_CHAR.OPEN_PAREN, using < 0 ? 0 : using)
  const close = matchParen(def, open)
  const where = PG_INDEX_WHERE.exec(def.slice(close + 1))?.[1]

  return { keys: def.slice(open + 1, close), where: where ?? null }
}

const readRename = (stmt: Node | undefined): RenameStep[] => {
  const rename = stmt !== undefined && 'RenameStmt' in stmt ? stmt.RenameStmt : undefined
  const table = rename?.relation?.relname
  const to = rename?.newname
  if (rename === undefined || table === undefined || to === undefined) {
    return []
  }

  // The new name stays in the schema of the old one.
  const schema = rename.relation?.schemaname ?? PG_SCHEMA.PUBLIC
  if (rename.renameType === PG_OBJECT_TYPE.TABLE) {
    return [
      {
        kind: RENAME_KIND.TABLE,
        from: toDisplayName({ schema, name: table }),
        to: toDisplayName({ schema, name: to }),
      },
    ]
  }

  // ALTER VIEW and ALTER MATERIALIZED VIEW rename columns too; only tables are drawn.
  const from = rename.subname
  const isTableColumn =
    rename.renameType === PG_OBJECT_TYPE.COLUMN && rename.relationType === PG_OBJECT_TYPE.TABLE

  return isTableColumn && from !== undefined
    ? [
        {
          kind: RENAME_KIND.COLUMN,
          table: toDisplayName({ schema, name: table }),
          from,
          to,
          // format('%I') quotes the base rename as PostgreSQL needs (loadPostgres).
          isQuoted: false,
        },
      ]
    : []
}
