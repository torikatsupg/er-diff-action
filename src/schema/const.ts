export const DIALECT = {
  SQLITE: 'sqlite',
  POSTGRES: 'postgres',
} as const

/** Referential actions, spelled as the databases spell them. */
export const ACTION = {
  NO_ACTION: 'NO ACTION',
  RESTRICT: 'RESTRICT',
  CASCADE: 'CASCADE',
  SET_NULL: 'SET NULL',
  SET_DEFAULT: 'SET DEFAULT',
} as const

/** Objects the diagram does not draw in v1; their changes go to the list of changes to review. */
export const OTHER_KIND = {
  VIEW: 'view',
  MATERIALIZED_VIEW: 'materialized view',
  TRIGGER: 'trigger',
  CHECK: 'check constraint',
  GENERATED_COLUMN: 'generated column',
  VIRTUAL_TABLE: 'virtual table',
} as const

/** Characters that matter when scanning SQL text. */
export const SQL_CHAR = {
  SINGLE_QUOTE: "'",
  DOUBLE_QUOTE: '"',
  BACKTICK: '`',
  OPEN_BRACKET: '[',
  CLOSE_BRACKET: ']',
  OPEN_PAREN: '(',
  CLOSE_PAREN: ')',
  SEMICOLON: ';',
  DASH: '-',
  SLASH: '/',
  STAR: '*',
  DOLLAR: '$',
} as const

export const IDENTIFIER_START = /[A-Za-z_]/
export const IDENTIFIER_PART = /[A-Za-z0-9_$]/
export const DOLLAR_TAG = /^\$[A-Za-z_]*\$/
export const WHITESPACE = /\s/

const IDENT = String.raw`(?:"(?:[^"]|"")+"|\x60(?:[^\x60]|\x60\x60)+\x60|\[[^\]]+\]|[A-Za-z_][A-Za-z0-9_$]*)`
const NAME = String.raw`(${IDENT}(?:\s*\.\s*${IDENT})?)`

/** ALTER TABLE <name> RENAME TO <name>, including PostgreSQL's IF EXISTS and ONLY. */
export const RENAME_TABLE = new RegExp(
  String.raw`^ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?${NAME}\s+RENAME\s+TO\s+${NAME}\s*$`,
  'i',
)

/** Splits a qualified name, but not at a "." inside a quoted identifier. */
export const QUALIFIED_NAME_SEPARATOR = /\s*\.\s*(?=(?:[^"]*"[^"]*")*[^"]*$)/

/** Default schemas, whose names are left out of table names. */
export const DEFAULT_SCHEMAS = ['public', 'main']

/** Multi-character tokens that start and end comments. */
export const SQL_TOKEN = {
  LINE_COMMENT: '--',
  BLOCK_COMMENT_START: '/*',
  BLOCK_COMMENT_END: '*/',
} as const

export const SQL_KEYWORD = {
  CHECK: 'CHECK',
} as const

/** Characters that open a string literal or a quoted identifier; a doubled one is an escape. */
export const QUOTE_CHARS = new Set<string>([
  SQL_CHAR.SINGLE_QUOTE,
  SQL_CHAR.DOUBLE_QUOTE,
  SQL_CHAR.BACKTICK,
])

/** The nesting depth at which the parenthesis that was opened is closed again. */
export const BALANCED_DEPTH = 0

export const WHITESPACE_RUN = /\s+/g

/** Separates a schema from a table name. */
export const QUALIFIED_SEPARATOR = '.'

export const DOUBLE_QUOTED_NAME = /^".*"$/
export const BACKTICK_QUOTED_NAME = /^`.*`$/
export const BRACKET_QUOTED_NAME = /^\[.*\]$/

/** The WHERE clause that ends a CREATE INDEX statement as SQLite stores it. */
export const SQLITE_INDEX_WHERE = /\bWHERE\b([\s\S]*)$/i
export const TRAILING_SEMICOLON = /;$/

/** A string literal, kept whole when SQL text is split around it. */
export const STRING_LITERAL = /('(?:[^']|'')*')/
export const PAREN_PADDING = /\s*([(),])\s*/g
/** A "name", `name` or [name] identifier, with what is inside the quotes captured. */
export const QUOTED_IDENTIFIER = /"((?:[^"]|"")*)"|`((?:[^`]|``)*)`|\[([^\]]*)\]/g

/** The words of the statements that write a file: ATTACH and VACUUM INTO. */
export const SQLITE_FILE_KEYWORD = /ATTACH|VACUUM/i
export const SQLITE_FILE_WRITE = /^(?:ATTACH\b|VACUUM\b[\s\S]*\bINTO\b)/i
/** Whitespace, comments and empty statements before a statement. */
export const SQLITE_LEADING_FILLER = /^(?:\s+|;|--[^\n]*(?:\n|$)|\/\*[\s\S]*?(?:\*\/|$))*/

export const SQLITE_TABLE_TYPE = {
  TABLE: 'table',
  VIRTUAL: 'virtual',
} as const

/** The hidden column of pragma_table_xinfo: 0 is an ordinary column, 2 and 3 are generated. */
export const SQLITE_HIDDEN = {
  NORMAL: 0,
  VIRTUAL_GENERATED: 2,
  STORED_GENERATED: 3,
} as const

export const SQLITE_INDEX_ORIGIN = {
  PRIMARY_KEY: 'pk',
} as const

/** SQLite reports its yes/no columns as 1 and 0. */
export const SQLITE_FLAG_ON = 1

/** The declared type that makes a single-column primary key an alias of the rowid. */
export const SQLITE_ROWID_TYPE = 'INTEGER'

export const SINGLE_COLUMN_KEY = 1

/** Every foreign key has a column at sequence 0, so these rows tell the keys apart. */
export const FIRST_SEQUENCE = 0

export const PG_SYSTEM_SCHEMAS = "('pg_catalog', 'information_schema', 'pg_toast')"

export const PG_SCHEMA = {
  PUBLIC: 'public',
} as const

export const PG_RELATION_TYPE = {
  BASE_TABLE: 'BASE TABLE',
  VIEW: 'VIEW',
} as const

export const PG_RELKIND = {
  MATERIALIZED_VIEW: 'm',
} as const

export const PG_CONSTRAINT_TYPE = {
  PRIMARY_KEY: 'p',
  FOREIGN_KEY: 'f',
  CHECK: 'c',
} as const

/** pg_constraint's one-letter codes for the referential actions. */
export const PG_ACTION_CODE = {
  a: ACTION.NO_ACTION,
  r: ACTION.RESTRICT,
  c: ACTION.CASCADE,
  n: ACTION.SET_NULL,
  d: ACTION.SET_DEFAULT,
} as const

/** pg_index.indkey holds 0 for a key that is an expression, not a column. */
export const PG_EXPRESSION_ATTNUM = 0

const PG_QUOTED = String.raw`(?:"(?:[^"]|"")*"|[^\s."]+)`

/** The start of pg_get_indexdef's output, up to what follows the table name. */
export const PG_INDEX_NAMES = new RegExp(
  String.raw`^CREATE (UNIQUE )?INDEX ${PG_QUOTED} ON (?:ONLY )?${PG_QUOTED}(?:\.${PG_QUOTED})? `,
)
/** Statements PostgreSQL refuses inside a transaction block. */
export const PG_OUTSIDE_TRANSACTION =
  /^(?:VACUUM|REINDEX|CREATE DATABASE|DROP DATABASE|ALTER SYSTEM)\b|\bCONCURRENTLY\b/i
export const PG_INDEX_USING = / USING \w+ \(/
export const PG_INDEX_WHERE = / WHERE \(?([\s\S]*?)\)?$/
