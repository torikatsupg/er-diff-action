import { isSameName, nameKey } from '../schema/name.ts'
import type { ForeignKey, Table } from '../schema/type.ts'
import { CARDINALITY } from './const.ts'
import type { RelationEnds } from './type.ts'

/**
 * Derives both ends of the relationship a foreign key expresses.
 *
 * - Parent end (how many parent rows a child row points to): exactly one when every
 *   referencing column is NOT NULL (or part of the primary key), otherwise zero or one.
 * - Child end (how many child rows can point to one parent row): zero or one when the
 *   referencing columns are unique (some unique key is within them), otherwise zero or more.
 *   A foreign key alone can never require a parent to have children, so "one or more"
 *   is not derived.
 */
export const deriveRelationEnds = (table: Table, fk: ForeignKey): RelationEnds => {
  const isRequired = fk.columns.every((name) => {
    const column = table.columns.find((c) => isSameName(c.name, name))
    return column ? column.notNull || column.pk > 0 : false
  })
  const referencing = new Set(fk.columns.map(nameKey))
  // A unique key wider than the foreign key does not make the foreign key unique.
  const isUnique = table.uniques.some(
    (set) => set.length > 0 && set.every((name) => referencing.has(nameKey(name))),
  )

  return {
    parent: isRequired ? CARDINALITY.ONE : CARDINALITY.ZERO_OR_ONE,
    child: isUnique ? CARDINALITY.ZERO_OR_ONE : CARDINALITY.ZERO_OR_MORE,
  }
}
