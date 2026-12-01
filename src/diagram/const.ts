import { STATUS } from '../diff/const.ts'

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

/** Rank direction of Graphviz: referencing tables above (vertical) or left of (horizontal) the tables they reference. */
export const RANKDIR = {
  [DIRECTION.VERTICAL]: 'TB',
  [DIRECTION.HORIZONTAL]: 'LR',
} as const

export const SPLINES = {
  [EDGE_STYLE.ORTHO]: 'ortho',
  [EDGE_STYLE.CURVED]: 'spline',
} as const

/** The side of a row a curved line leaves from or enters at. */
export const PORT_SIDE = {
  EAST: 'e',
  WEST: 'w',
} as const

export const COLORS = {
  [STATUS.REMOVED]: {
    fill: '#ffd7d5',
    line: '#cf222e',
    mark: '-',
  },
  [STATUS.ADDED]: {
    fill: '#d2f4d9',
    line: '#1a7f37',
    mark: '+',
  },
  [STATUS.CHANGED]: {
    fill: '#fff0a8',
    line: '#bf8700',
    mark: '~',
  },
} as const

/** Unchanged things are drawn in muted colours so the changes stand out. */
export const MUTED = {
  text: '#8c959f',
  line: '#c3cad2',
  border: '#d0d7de',
  header: '#f6f8fa',
} as const

export const TEXT = '#1f2328'
export const BORDER = '#57606a'
export const HEADER = '#dde3ea'

/** Rendered with Liberation Sans, which has the same metrics. */
export const FONT = 'Helvetica'

/** Texts longer than this are cut, so one long default does not widen a whole table. */
export const MAX_TEXT_LENGTH = 80
export const ELLIPSIS = '...'

/** Tables with more columns than this show only changed and key columns when collapsing. */
export const COLLAPSE_ABOVE = 8

/** Collapsing is worth a "+N unchanged columns" row only when it hides at least this many columns. */
export const MIN_COLLAPSED = 2

/** Zoom applied by resvg. Graphviz sizes the SVG in points and resvg reads a point as 4/3 pixels. */
export const SCALE = 1.5
export const PX_PER_PT = (4 / 3) * SCALE

/**
 * Graphviz lays text out with its own estimate of the font's widths. Drawing
 * the text this much smaller than the size used for layout leaves a margin,
 * so text never gets cut at the edge of a cell.
 */
export const TEXT_SHRINK = 0.92

export const FONT_FAMILY = 'Liberation Sans'

export const GRAPHVIZ_LEVEL = {
  ERROR: 'error',
} as const

export const GRAPHVIZ_STATUS = {
  SUCCESS: 'success',
} as const

export const SVG_SIZE = /<svg[^>]*\swidth="([\d.]+)pt"[^>]*\sheight="([\d.]+)pt"/
export const SVG_FONT_SIZE = /font-size="([\d.]+)"/g

/** Characters outside ASCII, counted per UTF-16 code unit like Graphviz does. */
export const NON_ASCII = /[\u0080-\uffff]/g

/** Control characters cannot appear in a label or a quoted DOT string. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: matching control characters is the point of this regex
export const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g

export const HTML_SPECIAL_CHAR = /[&<>"']/g
export const HTML_ESCAPE = new Map([
  ['&', '&amp;'],
  ['<', '&lt;'],
  ['>', '&gt;'],
  ['"', '&quot;'],
  ["'", '&#39;'],
])

export const DOT_SPECIAL_CHAR = /[\\"]/g
export const DOT_ESCAPE = new Map([
  ['\\', '\\\\'],
  ['"', '\\"'],
])
