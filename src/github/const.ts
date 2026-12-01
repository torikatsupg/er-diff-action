export const INPUT_DEFAULT = {
  ID: 'default',
  MAX_TABLES: '40',
  RETENTION_DAYS: '7',
} as const

export const COMMENT_PAGE_SIZE = 100

export const USER_TYPE = {
  BOT: 'Bot',
} as const

export const HTTP_STATUS = {
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  UNPROCESSABLE: 422,
} as const

export const PULL_REQUEST_EVENT = 'pull_request'

export const OUTPUT = {
  CHANGED: 'changed',
  SKIPPED: 'skipped',
  RISKY_CHANGES: 'risky-changes',
  IMAGE_URL: 'image-url',
  COMMENT_URL: 'comment-url',
} as const

/**
 * Every image is a parentless commit under this ref prefix. It is outside refs/heads and
 * refs/tags, so branches, tags and ordinary clones never show it.
 */
export const IMAGE_REF_PREFIX = 'er-diff-action/'

/**
 * The name of an image's ref after the prefix: when it expires, the pull request, the id,
 * and the run and attempt that wrote it.
 */
export const IMAGE_REF_NAME =
  /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z-pr(\d+)-((?!.*\.\.)[A-Za-z0-9._-]{1,64})-r(\d+)-(\d+)$/

export const DATE_SEPARATORS = /[-:]/g

export const IMAGE_COMMIT_MESSAGE = 'er-diff-action image'

export const GIT_ENTRY = {
  MODE: '100644',
  TYPE: 'blob',
} as const
