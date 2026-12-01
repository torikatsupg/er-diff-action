export const OBJECT_ID = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/

/** A large repository lists many files; the default 1 MiB buffer would fail `ls-tree`. */
export const MAX_BUFFER = 256 * 1024 * 1024

export const GIT_OBJECT_TYPE = {
  BLOB: 'blob',
} as const

export const GIT_FILE_MODE = {
  SYMLINK: '120000',
} as const

/** A leading "./" or "/" is dropped from a pattern: patterns are relative to the repository root. */
export const LEADING_DOT_SLASH_OR_SLASH = /^(?:\.\/|\/)/

/**
 * The directories at the start of a pattern that hold no glob syntax, which a matching path
 * must start with as written. `.` segments and backslashes, which Node reads as `/`, end it.
 */
export const LITERAL_DIRECTORY_PREFIX = /^(?:(?!\.\.?\/)[^/\\*?[\]{}()!+@]+\/)*/

/** Braces can join two dots of a pattern into a `..` segment, which cancels the directory before it. */
export const TWO_DOTS = /\..*\./s

/** What `git cat-file --batch` prints in place of the type for an object it does not have. */
export const BATCH_STATUS = {
  MISSING: 'missing',
} as const

export const LINE_FEED = 0x0a
