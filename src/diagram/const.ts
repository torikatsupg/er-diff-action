/** Which tables the diagram draws. */
export const SCOPE = {
  /** Changed tables and the tables directly linked to them by foreign keys. */
  RELATED: 'related',
  ALL: 'all',
} as const

export const EDGE_STYLE = {
  ORTHO: 'ortho',
  CURVED: 'curved',
} as const

export const DIRECTION = {
  VERTICAL: 'vertical',
  HORIZONTAL: 'horizontal',
} as const
