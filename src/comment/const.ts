import { RISK_KIND } from '../diff/const.ts'
import type { RiskKind } from '../diff/type.ts'

/** What the comment shows where the diagram goes. */
export const STORED_DIAGRAM = {
  STORED: 'stored',
  FAILED: 'failed',
  OMITTED: 'omitted',
} as const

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

/**
 * Version of what the comment shows. It is part of the marker's key, so bumping it
 * when the diagram or the comment changes redraws existing comments even if the
 * migrations did not change.
 */
export const FORMAT = 26

export const MARKER_PREFIX = 'er-diff-action'

// The id goes into an image ref's name, and a git ref name cannot contain "..".
export const MARKER_ID = /^(?!.*\.\.)[A-Za-z0-9._-]{1,64}$/
export const MARKER_KEY = /^[0-9a-f]{64}$/
export const MARKER_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/
// A value has no "=" and no space, so where one field ends and the next begins is never
// ambiguous and the match cannot backtrack exponentially on a body a person controls.
export const MARKER_COMMENT = /<!-- er-diff-action ((?:[a-z-]+=[^\s=]+(?: |(?=-->))){1,8})-->/g
export const MILLISECONDS = /\.\d{3}Z$/

export const MILLISECONDS_PER_DAY = 86400_000

/** GitHub rejects comments over 65,536 characters; stay well below. */
export const MAX_BODY = 60000

export const HEADING = '### ER diagram of schema changes'

/** How a line of the changes to review starts, before the count and the objects. */
export const RISK_LABEL = {
  [RISK_KIND.TABLE_REMOVED]: 'Drops tables',
  [RISK_KIND.COLUMN_REMOVED]: 'Drops columns',
  [RISK_KIND.NOT_NULL_ADDED]: 'Adds NOT NULL columns without a default',
  [RISK_KIND.NOT_NULL_SET]: 'Makes columns NOT NULL',
  [RISK_KIND.TYPE_CHANGED]: 'Changes column types',
  [RISK_KIND.PRIMARY_KEY_CHANGED]: 'Changes primary keys',
  [RISK_KIND.FOREIGN_KEY_ADDED]: 'Adds foreign keys',
  [RISK_KIND.UNIQUE_ADDED]: 'Adds unique keys',
  [RISK_KIND.UNIQUE_CHANGED]: 'Changes unique keys',
  [RISK_KIND.CHECK_ADDED]: 'Adds CHECK constraints',
  [RISK_KIND.CHECK_CHANGED]: 'Changes CHECK constraints',
  [RISK_KIND.TABLE_RENAMED]: 'Renames tables',
  [RISK_KIND.COLUMN_RENAMED]: 'Renames columns',
  [RISK_KIND.ON_DELETE_CASCADE]: 'Changes ON DELETE to CASCADE',
  [RISK_KIND.UNIQUE_REMOVED]: 'Drops unique keys',
  [RISK_KIND.OTHER_REMOVED]: 'Drops views, triggers and other objects',
  [RISK_KIND.OTHER_ADDED]: 'Adds views, triggers and other objects',
  [RISK_KIND.OTHER_CHANGED]: 'Changes views, triggers and other objects',
} as const satisfies Record<RiskKind, string>

export const MAX_ERROR_DETAIL = 4000

export const MARKDOWN_SPECIAL_CHAR = /([\\`*_[\]#|~])/g
export const BACKTICK = /`/g
export const LINE_BREAKS = /[\r\n]+/g
