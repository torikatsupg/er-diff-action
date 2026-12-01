import {
  BACKTICK_QUOTED_NAME,
  BRACKET_QUOTED_NAME,
  DEFAULT_SCHEMAS,
  DIALECT,
  DOUBLE_QUOTED_NAME,
  QUALIFIED_NAME_SEPARATOR,
  QUALIFIED_SEPARATOR,
  RENAME_TABLE,
} from './const.ts'
import { findTable, isSameName, useDialect } from './name.ts'
import { collapseWhitespace, splitStatements } from './sql.ts'
import type { Dialect, MigrationFile, Rename, Schema } from './type.ts'

/**
 * Table renames written in migrations (ALTER TABLE ... RENAME TO ...), in
 * order. A table renamed twice gives one rename from its first to its last
 * name. `files` are the migrations the pull request adds or changes.
 */
export const findRenames = (files: readonly MigrationFile[], dialect: Dialect): Rename[] => {
  useDialect(dialect)
  const steps = files
    .flatMap((file) => splitStatements(file.sql, dialect))
    .flatMap((statement): Rename[] => {
      const [, rawFrom, rawTo] = RENAME_TABLE.exec(collapseWhitespace(statement.text)) ?? []
      if (rawFrom === undefined || rawTo === undefined) {
        return []
      }

      const from = readIdentifier(rawFrom, dialect)
      const to = readIdentifier(rawTo, dialect)

      return [{ from, to: keepSchema(from, to, dialect) }]
    })
  const chains = steps.reduce<Rename[]>((joined, step) => {
    // A rename that starts where another ended extends that chain.
    const chain = joined.find((c) => isSameName(c.to, step.from))
    if (!chain) {
      return joined.concat(step)
    }

    return joined.map((c) => (c === chain ? { from: c.from, to: step.to } : c))
  }, [])

  return chains.filter((c) => !isSameName(c.from, c.to))
}

/**
 * Keeps the renames that explain the difference between the two schemas: the
 * old name exists only before and the new name only after. A table that is
 * created under a temporary name and renamed into place (the SQLite way of
 * changing a table) is not a rename of any table of the base.
 */
export const filterEffectiveRenames = (
  renames: readonly Rename[],
  before: Schema,
  after: Schema,
): Rename[] => {
  useDialect(after.dialect)

  return renames.flatMap((rename) => {
    const from = findTable(before.tables, rename.from)?.name
    const to = findTable(after.tables, rename.to)?.name
    const isExplained =
      from !== undefined &&
      to !== undefined &&
      !findTable(after.tables, rename.from) &&
      !findTable(before.tables, rename.to)

    return isExplained ? [{ from, to }] : []
  })
}

/**
 * Reads an identifier as the database would: quotes removed; unquoted names
 * folded to lower case for PostgreSQL. The default schema is dropped, as in
 * the schema readers.
 */
const readIdentifier = (raw: string, dialect: Dialect) => {
  const parts = raw.split(QUALIFIED_NAME_SEPARATOR).map((part) => {
    if (DOUBLE_QUOTED_NAME.test(part)) {
      return part.slice(1, -1).replace(/""/g, '"')
    }
    if (BACKTICK_QUOTED_NAME.test(part)) {
      return part.slice(1, -1).replace(/``/g, '`')
    }
    if (BRACKET_QUOTED_NAME.test(part)) {
      return part.slice(1, -1)
    }

    return dialect === DIALECT.POSTGRES ? part.toLowerCase() : part
  })
  const [schema, name, ...rest] = parts
  if (schema !== undefined && name !== undefined && rest.length === 0) {
    return DEFAULT_SCHEMAS.includes(schema) ? name : parts.join(QUALIFIED_SEPARATOR)
  }

  return parts.join(QUALIFIED_SEPARATOR)
}

/** PostgreSQL's new name stays in the old table's schema. */
const keepSchema = (from: string, to: string, dialect: Dialect) => {
  const [schema] = from.split(QUALIFIED_SEPARATOR)
  const isMoved = dialect === DIALECT.POSTGRES && from.includes(QUALIFIED_SEPARATOR)

  return isMoved && !to.includes(QUALIFIED_SEPARATOR) ? `${schema}${QUALIFIED_SEPARATOR}${to}` : to
}
