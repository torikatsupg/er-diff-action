export const INPUT_DEFAULT = {
  ID: 'default',
  MAX_TABLES: '40',
  MAX_PIXELS: '40000000',
  RETENTION_DAYS: '7',
} as const

/** A boolean input arrives as text. */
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
} as const

export const OUTPUT = {
  COMMENT_URL: 'comment-url',
} as const
