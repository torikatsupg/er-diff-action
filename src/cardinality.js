import { eqName, sameSet } from './model.js';

/**
 * Crow's foot end symbols, named by how many rows can be on that side.
 * The values are Graphviz arrow shapes; the first shape is drawn next to the node.
 */
export const SYMBOLS = Object.freeze({
  one: 'teetee', // exactly one
  zeroOrOne: 'teeodot', // zero or one
  oneOrMore: 'crowtee', // one or more
  zeroOrMore: 'crowodot', // zero or more
});

/** Short UML-style multiplicities, used in the diagram's text. */
export const MULTIPLICITY = Object.freeze({
  one: '1',
  zeroOrOne: '0..1',
  oneOrMore: '1..*',
  zeroOrMore: '0..*',
});

export const SYMBOL_LABELS = Object.freeze({
  one: 'exactly one',
  zeroOrOne: 'zero or one',
  oneOrMore: 'one or more',
  zeroOrMore: 'zero or more',
});

/**
 * Derives both ends of the relationship expressed by a foreign key.
 *
 * - Parent end (how many parent rows a child row points to): exactly one when
 *   every referencing column is NOT NULL (or part of the primary key),
 *   otherwise zero or one.
 * - Child end (how many child rows can point to one parent row): zero or one
 *   when the referencing columns are unique (some unique key is a subset of
 *   them), otherwise zero or more. A foreign key alone can never require a
 *   parent to have children, so "one or more" is not derived.
 *
 * @param {import('./model.js').Table} table  The child (referencing) table.
 * @param {import('./model.js').ForeignKey} fk
 * @returns {{parent: keyof typeof SYMBOLS, child: keyof typeof SYMBOLS}}
 */
export function relationEnds(table, fk) {
  const required = fk.columns.every((name) => {
    const col = table.columns.find((c) => eqName(c.name, name));
    return col ? col.notNull || col.pk > 0 : false;
  });
  const unique = table.uniques.some((u) => isSubset(u, fk.columns));
  return {
    parent: required ? 'one' : 'zeroOrOne',
    child: unique ? 'zeroOrOne' : 'zeroOrMore',
  };
}

/**
 * @param {string[]} subset
 * @param {string[]} set
 */
function isSubset(subset, set) {
  if (subset.length === 0) return false;
  if (sameSet(subset, set)) return true;
  const lower = new Set(set.map((x) => x.toLowerCase()));
  return subset.every((x) => lower.has(x.toLowerCase()));
}
