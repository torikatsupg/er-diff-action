/** The state a comment was written in; it decides whether a later run may skip drawing. */
export const STATE = {
  OK: 'ok',
  NO_CHANGE: 'nochange',
  OVERSIZE: 'oversize',
  NO_IMAGE: 'noimage',
  ERROR: 'error',
  CONFLICT: 'conflict',
} as const

/** Why the image could not be stored; the comment says what to fix. */
export const IMAGE_FAILURE = {
  NO_PERMISSION: 'no-permission',
  ERROR: 'error',
} as const

/**
 * The box an embedded diagram is shown in, in CSS pixels. GitHub drops style attributes,
 * so the size goes into the width and height attributes of the img. The height keeps a
 * large diagram from filling a laptop screen; the width stays under the comment column
 * (about 850 px wide next to the pull request sidebar), because GitHub's max-width: 100%
 * would narrow the image but keep the fixed height and stretch it.
 */
export const IMAGE_BOX = {
  WIDTH: 800,
  HEIGHT: 360,
} as const

/** Which side of the pull request a migration failed on. */
export const SIDE = {
  BASE: 'base',
  PULL_REQUEST: 'pull request',
} as const

/**
 * Version of what the comment shows. Bump it when the diagram or the comment
 * changes, so existing comments are redrawn even if the migrations did not change.
 */
export const FORMAT = 11

/** Markers written before the format field existed count as this format. */
export const LEGACY_FORMAT = 1

export const MARKER_PREFIX = 'er-diff-action'

// The id goes into an image ref's name, and a git ref name cannot contain "..".
export const MARKER_ID = /^(?!.*\.\.)[A-Za-z0-9._-]{1,64}$/
export const MARKER_KEY = /^[0-9a-f]{64}$/
export const MARKER_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/
export const MARKER_COMMENT = /<!-- er-diff-action ((?:[a-z-]+=[^\s=]+ ?){1,8})-->/g
export const MILLISECONDS = /\.\d{3}Z$/

export const MILLISECONDS_PER_DAY = 86400_000

/** GitHub rejects comments over 65,536 characters; stay well below. */
export const MAX_BODY = 60000

export const HEADING = '### ER diagram of schema changes'

/** Room kept for the text around the lists that the length of the fixed parts does not count. */
export const BODY_SLACK = 200

/** The risk list may take this share of what is left, so the full list keeps some room. */
export const RISK_SHARE = 0.6

/** Room for the heading and spacing of the risk list. */
export const RISK_OVERHEAD = 30

export const SHORT_SHA_LENGTH = 7
export const MAX_ERROR_DETAIL = 4000

export const MARKDOWN_SPECIAL_CHAR = /([\\`*_[\]#|~])/g
export const AMPERSAND = /&/g
export const LESS_THAN = /</g
export const GREATER_THAN = />/g
export const DOUBLE_QUOTE = /"/g
export const AT_SIGN = /@/g
export const BACKTICK = /`/g
export const LINE_BREAKS = /[\r\n]+/g

export const NOT_FOUND = -1
