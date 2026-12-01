export const STATUS = {
  ADDED: 'added',
  REMOVED: 'removed',
  CHANGED: 'changed',
} as const

export const CARDINALITY = {
  ONE: 'one',
  ZERO_OR_ONE: 'zeroOrOne',
  ONE_OR_MORE: 'oneOrMore',
  ZERO_OR_MORE: 'zeroOrMore',
} as const

/** Crow's foot ends as Graphviz arrow shapes; the first shape is drawn next to the node. */
export const SYMBOL = {
  [CARDINALITY.ONE]: 'teetee',
  [CARDINALITY.ZERO_OR_ONE]: 'teeodot',
  [CARDINALITY.ONE_OR_MORE]: 'crowtee',
  [CARDINALITY.ZERO_OR_MORE]: 'crowodot',
} as const

/** Short UML-style multiplicities used in text. */
export const MULTIPLICITY = {
  [CARDINALITY.ONE]: '1',
  [CARDINALITY.ZERO_OR_ONE]: '0..1',
  [CARDINALITY.ONE_OR_MORE]: '1..*',
  [CARDINALITY.ZERO_OR_MORE]: '0..*',
} as const

export const RISK_KIND = {
  TABLE_REMOVED: 'table removed',
  TABLE_RENAMED: 'table renamed',
  COLUMN_REMOVED: 'column removed',
  NOT_NULL: 'not null',
  TYPE_CHANGED: 'type changed',
  PRIMARY_KEY_CHANGED: 'primary key changed',
  UNIQUE_ADDED: 'unique added',
  FOREIGN_KEY_ADDED: 'foreign key added',
  ON_DELETE_CASCADE: 'on delete cascade',
  INDEX_REMOVED: 'index removed',
  OTHER_ADDED: 'other added',
  OTHER_REMOVED: 'other removed',
  OTHER_CHANGED: 'other changed',
} as const

/** The markers a column carries in the box when it is part of a key. */
export const KEY_LABEL = {
  PRIMARY_KEY: 'PK',
  FOREIGN_KEY: 'FK',
  UNIQUE: 'UQ',
  INDEX: 'IX',
} as const

/** Added to a unique or ordinary index label when the index only covers some rows. */
export const PARTIAL_MARK = '*'

/** Stands for "nothing" in "old → new" texts. */
export const EMPTY_MARK = '—'
