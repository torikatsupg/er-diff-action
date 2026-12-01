import type { SchemaDiff } from '../diff/type.ts'
import { compareNames, createNameRules } from '../schema/name.ts'
import type { Schema } from '../schema/type.ts'
import { SCOPE } from './const.ts'
import type { Scope } from './type.ts'

/**
 * Chooses the tables to draw.
 *
 * - scope "related" (default): tables that changed, plus tables linked to them
 *   by a foreign key (in either direction, in either version).
 * - scope "all": every table.
 *
 * Returns NameRules.toKey() names, sorted so the result does not depend on the schemas' order.
 */
export const selectTables = (
  before: Schema,
  after: Schema,
  diff: SchemaDiff,
  scope: Scope,
): Set<string> => {
  const names = createNameRules(after.dialect)
  const changed = new Set(diff.tables.keys())
  const neighbours = [before, after].flatMap((schema) =>
    [...schema.tables.values()].flatMap((table) => {
      const child = names.toKey(table.name)
      if (scope === SCOPE.ALL) {
        return [child]
      }

      return table.foreignKeys.flatMap((fk) => {
        const parentTable = names.findTable(schema.tables, fk.refTable)
        if (!parentTable) {
          return []
        }
        const parent = names.toKey(parentTable.name)

        return [...(changed.has(child) ? [parent] : []), ...(changed.has(parent) ? [child] : [])]
      })
    }),
  )

  return new Set([...changed, ...neighbours].sort(compareNames))
}
