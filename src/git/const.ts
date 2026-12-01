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
