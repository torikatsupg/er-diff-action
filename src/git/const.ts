export const OBJECT_ID = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/

/** A large repository lists many files; the default 1 MiB buffer would fail `ls-tree`. */
export const MAX_BUFFER = 256 * 1024 * 1024

export const GIT_OBJECT_TYPE = {
  BLOB: 'blob',
} as const

export const GIT_FILE_MODE = {
  SYMLINK: '120000',
} as const

/** How migration files are sorted. */
export const ORDER = {
  NUMERIC: 'numeric',
  LEXICAL: 'lexical',
} as const

export const PATH_SEPARATOR = '/'

/** Characters that have a meaning in a glob pattern. */
export const GLOB_CHAR = {
  STAR: '*',
  QUESTION: '?',
  OPEN_BRACKET: '[',
  CLOSE_BRACKET: ']',
  OPEN_BRACE: '{',
  CLOSE_BRACE: '}',
  COMMA: ',',
  SLASH: PATH_SEPARATOR,
} as const

export const BACKSLASH = /\\/g
export const LEADING_DOT_SLASH = /^\.\//
export const LEADING_SLASH = /^\//
export const REGEXP_SPECIAL_CHAR = /[.+^$()|\\/]/g
export const NEGATED_CLASS = /^!/
export const DIGIT_OR_NON_DIGIT_RUN = /(\d+)|(\D+)/g
export const STARTS_WITH_DIGIT = /^\d/
