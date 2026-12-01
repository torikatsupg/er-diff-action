export const DIALECT = {
  SQLITE: 'sqlite',
  POSTGRES: 'postgres',
} as const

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

export const SQL_CHAR = {
  SINGLE_QUOTE: "'",
  DOUBLE_QUOTE: '"',
  BACKTICK: '`',
  OPEN_BRACKET: '[',
  CLOSE_BRACKET: ']',
  OPEN_PAREN: '(',
  CLOSE_PAREN: ')',
  COMMA: ',',
} as const

export const IDENTIFIER_START = /[A-Za-z_\u0080-\uffff]/
export const IDENTIFIER_PART = /[A-Za-z0-9_$\u0080-\uffff]/
export const WHITESPACE = /\s/
export const DIGIT = /[0-9]/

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

export const BALANCED_DEPTH = 0

export const WHITESPACE_RUN = /\s+/g

export const QUALIFIED_SEPARATOR = '.'

export const SQLITE_INDEX_WHERE = /\bWHERE\b([\s\S]*)$/i
export const TRAILING_SEMICOLON = /;$/

/** Pieces of SQL text that a column rename looks at (renameColumnInSql). */
export const SQL_PIECE = {
  /** An identifier written without quotes. */
  WORD: 'word',
  /** A quoted identifier. */
  QUOTED: 'quoted',
  SPACE: 'space',
  /** A string literal, a comment or a punctuation character. */
  OTHER: 'other',
} as const

/** Pieces around a name that make it something other than a column: a call, a qualifier, a field or a type. */
export const NOT_COLUMN_BEFORE = new Set(['.', ':'])
export const NOT_COLUMN_AFTER = new Set(['(', '.'])
export const COLLATE_KEYWORD = 'COLLATE'

/** Names a dialect writes without quotes; any other name is quoted when a rename writes it. */
export const SQLITE_PLAIN_IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_$]*$/
export const PG_PLAIN_IDENTIFIER = /^[a-z_][a-z0-9_]*$/

/** The kinds of rename a migration can make (findRenames). */
export const RENAME_KIND = {
  TABLE: 'table',
  COLUMN: 'column',
} as const

export const SQL_QUOTED = /('(?:[^']|'')*'|"(?:[^"]|"")*"|`(?:[^`]|``)*`|\[[^\]]*\])/
export const PAREN_PADDING = /\s*([(),])\s*/g
export const QUOTED_IDENTIFIER = /"((?:[^"]|"")*)"|`((?:[^`]|``)*)`|\[([^\]]*)\]/g

/** The words of the statements that write a file: ATTACH and VACUUM INTO. */
export const SQLITE_FILE_KEYWORD = /ATTACH|VACUUM/i
export const SQLITE_RENAME_KEYWORD = /RENAME/i
export const SQLITE_FILE_WRITE = /^(?:ATTACH\b|VACUUM\b[\s\S]*\bINTO\b)/i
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

export const PG_INDEX_NAMES = new RegExp(
  String.raw`^CREATE (UNIQUE )?INDEX ${PG_QUOTED} ON (?:ONLY )?${PG_QUOTED}(?:\.${PG_QUOTED})? `,
)
/**
 * Statements PostgreSQL refuses inside a transaction block, by libpg-query node
 * type. A CONCURRENTLY statement is found by its `concurrent` flag instead.
 */
export const PG_OUTSIDE_TRANSACTION = [
  'VacuumStmt',
  'ReindexStmt',
  'CreatedbStmt',
  'DropdbStmt',
  'AlterSystemStmt',
]
export const PG_CONCURRENT_FLAG = 'concurrent'

export const PG_OBJECT_TYPE = {
  TABLE: 'OBJECT_TABLE',
  COLUMN: 'OBJECT_COLUMN',
} as const
/** String literals and quoted identifiers of the definitions PostgreSQL writes. */
export const PG_QUOTED_PARTS = /('(?:[^']|'')*'|"(?:[^"]|"")*")/
export const PG_INDEX_USING = / USING \w+ \(/
export const PG_INDEX_WHERE = / WHERE \(?([\s\S]*?)\)?$/
