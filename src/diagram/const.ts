import { CARDINALITY, STATUS } from '../diff/const.ts'

/** How far a diagram got: planned as DOT, rendered as PNG, or left out. */
export const DIAGRAM = {
  PLANNED: 'planned',
  RENDERED: 'rendered',
  OMITTED: 'omitted',
} as const

export const SCOPE = {
  /** Changed tables and the tables directly linked to them by foreign keys. */
  RELATED: 'related',
  ALL: 'all',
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
    fill: '#fff8c5',
    // Amber dark enough for the line and its label on white (4.9:1).
    line: '#9a6700',
    mark: '~',
  },
} as const

/** Crow's foot ends as Graphviz arrow shapes; the first shape is drawn next to the node. */
export const SYMBOL = {
  [CARDINALITY.ONE]: 'teetee',
  [CARDINALITY.ZERO_OR_ONE]: 'teeodot',
  [CARDINALITY.ONE_OR_MORE]: 'crowtee',
  [CARDINALITY.ZERO_OR_MORE]: 'crowodot',
} as const

/** Key markers in the boxes. */
export const KEY_LABEL = {
  PRIMARY_KEY: 'PK',
  FOREIGN_KEY: 'FK',
  UNIQUE: 'UQ',
  INDEX: 'IX',
} as const

/** Follows UQ or IX for a partial index. */
export const PARTIAL_MARK = '*'

/** The order of the markers in a key cell. */
export const KEY_ORDER = Object.values(KEY_LABEL)

/**
 * The "?" of a column that became NOT NULL (removed) or nullable (added). The line
 * colours are only just readable as small text on the changed row (5.0:1 and 4.7:1),
 * so these are the next darker shades of the same red and green (7.3:1 and 6.9:1 on
 * the changed row).
 */
export const NULL_CHANGE_TEXT = {
  [STATUS.REMOVED]: '#a40e26',
  [STATUS.ADDED]: '#116329',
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

/** The size of the text in the rows, which the labels on the lines match. */
export const ROW_FONT_SIZE = 11

/** Footer rows, the `+N unchanged columns` row and defaults, a step below the rows. */
export const SMALL_FONT_SIZE = ROW_FONT_SIZE - 2

/**
 * The rule that closes the columns off from the footer rows, in points: thicker
 * than the table's border, so the footer reads as a section of its own.
 */
export const FOOTER_RULE_WIDTH = 2

/** Rendered with Liberation Sans, which has the same metrics. */
export const FONT = 'Helvetica'

/** Texts longer than this are cut, so one long default does not widen a whole table. */
export const MAX_TEXT_LENGTH = 80
export const ELLIPSIS = '...'

/**
 * A footer row wraps a part longer than MAX_TEXT_LENGTH onto lines of its own, so a
 * line is cut only past this length, for pathological text such as a long expression.
 */
export const MAX_FOOTER_LINE_LENGTH = 160

/** A footer row of at most this many lines, its name and one part, is joined into one line when it fits. */
export const MAX_JOINED_FOOTER_LINES = 2

/** Indents the lines of a footer row after its first, under the name of the key. */
export const FOOTER_INDENT = '   '

/** Where a footer part too long for one line breaks: old on one line, `→ new` on the next. */
export const ARROW = ' →'

/**
 * A default is cut at this length in a row. Real schemas mostly use literals of up to
 * 17 characters (`CURRENT_TIMESTAMP`); the long ones, such as `unixepoch('subsec') * 1000`
 * (26), would widen every table.
 */
export const MAX_DEFAULT_LENGTH = 20

/** The diagram is left out when its PNG would have more pixels (width × height) than this even at MIN_SCALE. */
export const MAX_PIXELS = 40_000_000

/** Changed tables with more columns than this show only changed and key columns when collapsing. */
export const COLLAPSE_ABOVE = 8

/** Collapsing is worth a "+N unchanged columns" row only when it hides at least this many columns. */
export const MIN_COLLAPSED = 2

/** Graphviz sizes the SVG in points and resvg reads a point as 4/3 pixels at zoom 1. */
export const PX_PER_PT = 4 / 3

/** A diagram is drawn at the largest zoom from MIN_SCALE to this that keeps it within MAX_PIXELS. */
export const MAX_SCALE = 1.5

/** Below this zoom the 9pt notes are hard to read, so the diagram is left out instead. */
export const MIN_SCALE = 1

export const SCALE_STEP = 0.01

export const MIN_STEP = Math.round(MIN_SCALE / SCALE_STEP)

/**
 * The PNG is drawn at most this many times: the size resvg draws differs from the measure
 * by a pixel at most, so the first try or the next one fits, and a render costs time and memory.
 */
export const MAX_RENDER_ATTEMPTS = 3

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

export const DOT_SPECIAL_CHAR = /[\\"]/g
export const DOT_ESCAPE = new Map([
  ['\\', '\\\\'],
  ['"', '\\"'],
])

/** The first bytes of every PNG file. */
export const PNG_SIGNATURE = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)

export const PNG_CHUNK = {
  HEADER: 'IHDR',
  DATA: 'IDAT',
  END: 'IEND',
} as const

/**
 * IHDR holds the width and height, then 1 byte each for the bit depth, the colour type,
 * and the compression, filter and interlace methods, which are all 0.
 */
export const PNG_HEADER = {
  LENGTH: 13,
  BIT_DEPTH: 8,
  /** Truecolour without alpha. */
  COLOR_TYPE_RGB: 2,
} as const

/**
 * Filter type 0 (None) on every row. On diagrams it compressed smaller than Sub, Up,
 * Average, Paeth and choosing a filter per row, and it costs nothing to apply.
 */
export const PNG_FILTER_NONE = 0

/** zlib's default. Levels 8 and 9 save about 5% more and take two to five times longer. */
export const PNG_DEFLATE_LEVEL = 6

export const RGBA_CHANNELS = 4
export const RGB_CHANNELS = 3
export const UINT32_BYTES = 4
