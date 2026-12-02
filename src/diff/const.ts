export const STATUS = {
  ADDED: 'added',
  REMOVED: 'removed',
  CHANGED: 'changed',
} as const

/** The two sides compared, as the comment names them. */
export const SIDE = {
  BASE: 'base',
  PULL_REQUEST: 'pull request',
} as const

/** How compareMigrations ended. */
export const COMPARISON = {
  COMPARED: 'compared',
  FAILED: 'failed',
} as const

/** How applying one side's migrations ended, inside compareMigrations. */
export const SIDE_LOAD = {
  LOADED: 'loaded',
  FAILED: 'failed',
} as const

export const CARDINALITY = {
  ONE: 'one',
  ZERO_OR_ONE: 'zeroOrOne',
  ONE_OR_MORE: 'oneOrMore',
  ZERO_OR_MORE: 'zeroOrMore',
} as const

export const MULTIPLICITY = {
  [CARDINALITY.ONE]: '1',
  [CARDINALITY.ZERO_OR_ONE]: '0..1',
  [CARDINALITY.ONE_OR_MORE]: '1..*',
  [CARDINALITY.ZERO_OR_MORE]: '0..*',
} as const

/**
 * The kinds of risky changes, in the order of severity the comment lists them in:
 * data loss, then changes that can fail on existing rows, then the rest.
 */
export const RISK_KIND = {
  TABLE_REMOVED: 'table removed',
  COLUMN_REMOVED: 'column removed',
  NOT_NULL_ADDED: 'not null added',
  NOT_NULL_SET: 'not null set',
  TYPE_CHANGED: 'type changed',
  PRIMARY_KEY_CHANGED: 'primary key changed',
  FOREIGN_KEY_ADDED: 'foreign key added',
  UNIQUE_ADDED: 'unique added',
  UNIQUE_CHANGED: 'unique changed',
  CHECK_ADDED: 'check added',
  CHECK_CHANGED: 'check changed',
  TABLE_RENAMED: 'table renamed',
  COLUMN_RENAMED: 'column renamed',
  ON_DELETE_CASCADE: 'on delete cascade',
  UNIQUE_REMOVED: 'unique removed',
  OTHER_REMOVED: 'other removed',
  OTHER_ADDED: 'other added',
  OTHER_CHANGED: 'other changed',
} as const

/** Stands for "nothing" in "old → new" texts. */
export const EMPTY_MARK = '—'

/** The characters that quote an identifier in SQLite or PostgreSQL. */
export const IDENTIFIER_QUOTE = /["`[\]]/g
