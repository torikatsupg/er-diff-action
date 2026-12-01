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
