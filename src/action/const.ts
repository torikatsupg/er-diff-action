export const INPUT_DEFAULT = {
  ID: 'default',
  MAX_TABLES: '40',
  MAX_PIXELS: '40000000',
  RETENTION_DAYS: '7',
  IMAGE_BRANCH: 'er-diff-images',
} as const

export const BOOLEAN_INPUT = {
  TRUE: 'true',
  FALSE: 'false',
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

export const OUTPUT = {
  COMMENT_URL: 'comment-url',
} as const

/**
 * Branch names the action accepts for image-branch: segments of letters, digits, ".", "_"
 * and "-" joined by "/", none starting with "." or "-" or ending with "." or ".lock", no
 * "..", and nothing under "refs/" (git check-ref-format, narrowed).
 */
export const BRANCH_NAME =
  /^(?!refs\/)(?!.*\.\.)(?!.*\.(?:lock)?(?:\/|$))[A-Za-z0-9][A-Za-z0-9._-]*(?:\/[A-Za-z0-9][A-Za-z0-9._-]*)*$/

export const MAX_BRANCH_NAME = 100

/** Git resolves this name to the checked-out commit, so it cannot name the image branch. */
export const HEAD_REF = 'HEAD'

/**
 * Name of an image on the image branch: when it expires, the pull request, the id and the
 * start of the fingerprint. The groups are the date and time of the expiry.
 */
export const IMAGE_FILE_NAME =
  /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z-pr\d+-[A-Za-z0-9._-]{1,64}-[0-9a-f]{16}\.png$/

export const KEY_IN_FILE_NAME = 16

export const DATE_SEPARATORS = /[-:]/g

/** Every commit on the image branch has this message; a branch whose tip has another is not ours. */
export const IMAGE_COMMIT_MESSAGE = 'er-diff-action images'

export const GIT_ENTRY = {
  MODE: '100644',
  TYPE: 'blob',
} as const

/**
 * A tip with a parent is a lock taken by a job that is about to replace it. A lock older
 * than this was left by a job that stopped, and may be taken over.
 */
export const LOCK_TTL_MS = 60_000

export const MAX_PUBLISH_ATTEMPTS = 10

/** Base wait before trying again; a random share is added so jobs that collided spread out. */
export const RETRY_DELAY_MS = 2000

export const PUBLISH_STEP = {
  DONE: 'done',
  RETRY: 'retry',
  NOT_OURS: 'not-ours',
  REFUSED: 'refused',
} as const

export const REF_WRITE = {
  DONE: 'done',
  UNPROCESSABLE: 'unprocessable',
  FAILED: 'failed',
} as const
