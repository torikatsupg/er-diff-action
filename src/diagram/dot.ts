import { deriveRelationEnds } from '../diff/cardinality.ts'
import { EMPTY_MARK, KEY_LABEL, STATUS, SYMBOL } from '../diff/const.ts'
import { buildKeyLabels } from '../diff/keys.ts'
import type { KeyLabels, Status, TableDiff } from '../diff/type.ts'
import { ACTION } from '../schema/const.ts'
import { compareNames, findTable, isSameName, nameKey, useDialect } from '../schema/name.ts'
import type { Column, ForeignKey, Index, Schema, Table } from '../schema/type.ts'
import {
  BORDER,
  COLLAPSE_ABOVE,
  COLORS,
  CONTROL_CHARS,
  DIRECTION,
  DOT_ESCAPE,
  DOT_SPECIAL_CHAR,
  EDGE_STYLE,
  ELLIPSIS,
  FONT,
  HEADER,
  HTML_ESCAPE,
  HTML_SPECIAL_CHAR,
  MAX_TEXT_LENGTH,
  MIN_COLLAPSED,
  MUTED,
  NON_ASCII,
  PORT_SIDE,
  RANKDIR,
  SPLINES,
  TEXT,
} from './const.ts'
import type { DotOptions, EdgeOptions, EdgePlan, PortSide, Row, TableNode } from './type.ts'

/**
 * Builds the DOT source of one diagram that overlays the schema before and
 * after the change, in crow's foot notation: lines connect tables and show
 * the cardinality; the PK / FK / UQ / IX markers in the boxes show which
 * columns take part.
 *
 * Tables point up (vertical) or left (horizontal) to the tables they reference.
 * Without lineLabels, a change to a relationship is only written under the child
 * table's columns, not on the line.
 */
export const buildDot = ({
  before,
  after,
  diff,
  selected,
  title,
  edgeStyle,
  direction,
  collapse,
  lineLabels = false,
}: DotOptions) => {
  useDialect(after.dialect)
  const nodes = buildNodes(before, after, diff.tables, selected, collapse)
  const nodeList = [...nodes.values()]
  const options = {
    isOrtho: edgeStyle === EDGE_STYLE.ORTHO,
    isVertical: direction === DIRECTION.VERTICAL,
    hasLineLabels: lineLabels,
  }
  const plans = nodeList.flatMap((node) => planEdges(node, before, after))
  // Unchanged relationships first; with outputorder=edgesfirst all lines go behind the boxes.
  const unchanged = plans.filter((plan) => plan.status === undefined)
  const changed = plans.filter((plan) => plan.status !== undefined)
  const lines = [
    'digraph er {',
    `  graph [rankdir=${RANKDIR[direction]}, splines=${SPLINES[edgeStyle]}, outputorder=edgesfirst, forcelabels=true, ` +
      `nodesep=0.5, ranksep=1.1, pad=0.3, bgcolor="white", fontname="${FONT}", fontsize=16, labelloc=t, labeljust=l, ` +
      `label="${escapeDotString(title)}"];`,
    `  node [shape=plain, fontname="${FONT}", fontsize=11, fontcolor="${MUTED.text}"];`,
    `  edge [dir=both, color="${MUTED.line}", arrowsize=0.9, penwidth=1.2, fontname="${FONT}"];`,
    ...nodeList.map((node) => `  ${node.id} [label=<${drawTable(node)}>];`),
    ...(nodes.size === 0
      ? [
          `  empty [shape=box, style="rounded,dashed", color="${MUTED.border}", label="(no tables)"];`,
        ]
      : []),
    ...[...unchanged, ...changed].flatMap((plan) => drawEdge(plan, nodes, options) ?? []),
    '}',
  ]

  return `${lines.join('\n')}\n`
}

/**
 * Escapes text for a double-quoted DOT string.
 */
const escapeDotString = (text: string) =>
  text.replace(DOT_SPECIAL_CHAR, (char) => DOT_ESCAPE.get(char) ?? char).replace(CONTROL_CHARS, ' ')

/** The selected tables of both versions, sorted by name, as nodes keyed by nameKey(). */
const buildNodes = (
  before: Schema,
  after: Schema,
  tableDiffs: Map<string, TableDiff>,
  selected: ReadonlySet<string>,
  collapse: boolean,
) => {
  const nameByKey = new Map(
    [before, after]
      .flatMap((schema) => [...schema.tables.values()])
      .filter((table) => selected.has(nameKey(table.name)))
      .map((table): [string, string] => [nameKey(table.name), table.name]),
  )
  const sorted = [...nameByKey].sort(([a], [b]) => compareNames(a, b))

  return new Map(
    sorted.flatMap(([key, name], i): [string, TableNode][] => {
      const tableBefore = findTable(before.tables, name)
      const tableAfter = findTable(after.tables, name)
      const table = tableAfter ?? tableBefore
      if (!table) {
        return []
      }
      const diff = tableDiffs.get(key)
      const labelsBefore = tableBefore ? buildKeyLabels(tableBefore) : null
      const labelsAfter = tableAfter ? buildKeyLabels(tableAfter) : null
      const rows = mergeColumns(tableBefore, tableAfter, table, diff)

      return [
        [
          key,
          {
            table,
            before: tableBefore,
            after: tableAfter,
            diff,
            rows,
            visible: listVisibleRows(rows, labelsBefore, labelsAfter, collapse),
            labelsBefore,
            labelsAfter,
            id: `t${i}`,
            lineLabelCount: 0,
          },
        ],
      ]
    }),
  )
}

/**
 * Merges the columns of both versions of a table: the new order, with removed
 * columns kept next to the column they followed before.
 */
const mergeColumns = (
  before: Table | undefined,
  after: Table | undefined,
  table: Table,
  tableDiff: TableDiff | undefined,
) => {
  const findColumn = (version: Table | undefined, name: string) =>
    version?.columns.find((column) => isSameName(column.name, name)) ?? null
  const diffOf = (name: string) => tableDiff?.columns.get(nameKey(name))
  const rows = table.columns.map(
    (column): Row => ({
      name: column.name,
      current: column,
      diff: diffOf(column.name),
      before: findColumn(before, column.name),
      after: findColumn(after, column.name),
    }),
  )
  if (!before || !after) {
    return rows
  }

  return before.columns.reduce(
    (merged, column) => {
      const index = merged.rows.findIndex((row) => isSameName(row.name, column.name))
      if (index >= 0) {
        return { rows: merged.rows, previous: index }
      }
      const removed = {
        name: column.name,
        current: column,
        diff: diffOf(column.name),
        before: column,
        after: null,
      } satisfies Row

      return {
        rows: merged.rows.toSpliced(merged.previous + 1, 0, removed),
        previous: merged.previous + 1,
      }
    },
    { rows, previous: -1 },
  ).rows
}

/** Large tables show only changed and key columns, unless that would hide a single column. */
const listVisibleRows = (
  rows: readonly Row[],
  labelsBefore: KeyLabels | null,
  labelsAfter: KeyLabels | null,
  collapse: boolean,
) => {
  const all = new Set(rows.map((_, i) => i))
  if (!collapse || rows.length <= COLLAPSE_ABOVE) {
    return all
  }
  const isKey = (labels: readonly string[] | undefined) =>
    (labels ?? []).some((label) => !label.startsWith(KEY_LABEL.INDEX))
  const keep = new Set(
    rows.flatMap((row, i) => {
      const key = nameKey(row.name)
      const isShown =
        row.diff || isKey(labelsBefore?.columns.get(key)) || isKey(labelsAfter?.columns.get(key))

      return isShown ? [i] : []
    }),
  )

  return rows.length - keep.size >= MIN_COLLAPSED ? keep : all
}

/** The lines of a child table: those removed (as of before) and those it has now. */
const planEdges = (child: TableNode, before: Schema, after: Schema): EdgePlan[] => [
  ...(child.before ? planRemovedEdges(child, child.before, before) : []),
  ...(child.after ? planCurrentEdges(child, child.after, after) : []),
]

const planRemovedEdges = (child: TableNode, table: Table, schema: Schema) =>
  (child.diff?.relations.removed ?? []).map(
    (fk): EdgePlan => ({ child, schema, table, fk, status: STATUS.REMOVED, what: [] }),
  )

const planCurrentEdges = (child: TableNode, table: Table, schema: Schema) =>
  table.foreignKeys.map((fk): EdgePlan => {
    const change = child.diff?.relations.changed.find((relation) => relation.after === fk)
    if (change) {
      return { child, schema, table, fk, status: STATUS.CHANGED, what: change.what }
    }
    const isAdded = child.diff?.relations.added.includes(fk)

    return { child, schema, table, fk, status: isAdded ? STATUS.ADDED : undefined, what: [] }
  })

/**
 * One line, or null when the table it points at is not drawn. A relationship that
 * changed is drawn through a small node that holds its name when lineLabels is on;
 * otherwise it is a coloured line: dashed red (old) and green (new) when it points at
 * another table, one yellow line when it still connects the same two tables.
 */
const drawEdge = (
  { child, schema, table, fk, status, what }: EdgePlan,
  nodes: Map<string, TableNode>,
  { isOrtho, isVertical, hasLineLabels }: EdgeOptions,
) => {
  const parentTable = findTable(schema.tables, fk.refTable)
  const parent = parentTable && nodes.get(nameKey(parentTable.name))
  if (!parent) {
    return null
  }
  const ends = deriveRelationEnds(table, fk)
  // Horizontal curved lines start at the referencing row and end at the
  // referenced row: the child is usually left of its parent, so leave on the
  // right and enter on the left. Vertically, lines from row sides would loop
  // around the boxes, so they connect the boxes like ortho lines do.
  const isRowToRow = !isOrtho && !isVertical
  const from = isRowToRow
    ? `${child.id}${drawPort(child, fk.columns[0], PORT_SIDE.EAST)}`
    : child.id
  const to = isRowToRow
    ? `${parent.id}${drawPort(parent, fk.refColumns[0], PORT_SIDE.WEST)}`
    : parent.id
  const tail = `arrowtail=${SYMBOL[ends.child]}`
  const head = `arrowhead=${SYMBOL[ends.parent]}`
  if (!status) {
    return `  ${from} -> ${to} [${tail}, ${head}];`
  }
  const color = COLORS[status].line
  const style = [
    `color="${color}"`,
    'penwidth=2.2',
    ...(status === STATUS.REMOVED ? ['style=dashed'] : []),
  ].join(', ')
  if (!hasLineLabels) {
    return `  ${from} -> ${to} [${tail}, ${head}, ${style}];`
  }
  // Graphviz places nodes so they never overlap, whereas edge labels (and
  // xlabels) can end up under a box with ortho lines and rankdir=LR. The line
  // passes behind the name's white background.
  const label = `${child.id}_${status.charAt(0)}${child.lineLabelCount}`
  child.lineLabelCount += 1
  const details = status === STATUS.CHANGED ? what : listActions(fk)

  return [
    `  ${label} [shape=plain, label=<${drawEdgeLabel(fk, color, details)}>];`,
    `  ${from} -> ${label} [${tail}, arrowhead=none, ${style}];`,
    `  ${label} -> ${to} [arrowtail=none, ${head}, ${style}];`,
  ].join('\n')
}

/** The port of the row that holds the column, when that row is drawn. */
const drawPort = (node: TableNode, column: string | undefined, side: PortSide) => {
  const index = node.rows.findIndex((row) => isSameName(row.name, column ?? ''))

  return index >= 0 && node.visible.has(index) ? `:"c${index}${side}":${side}` : ''
}

const drawEdgeLabel = (fk: ForeignKey, color: string, details: readonly string[]) => {
  const text = [`${fk.columns.join(', ')} → ${fk.refTable}`, ...details]
    .map((line) => escapeHtml(truncate(line)))
    .join('<BR/>')

  return (
    '<TABLE BORDER="0" CELLBORDER="0" CELLSPACING="0" CELLPADDING="2" BGCOLOR="white">' +
    `<TR><TD><FONT POINT-SIZE="9" COLOR="${color}">${text}</FONT></TD></TR></TABLE>`
  )
}

/**
 * Escapes text for a Graphviz HTML-like label. Graphviz has no width for
 * characters outside ASCII and counts each as a space, so a space is added
 * for each of them to keep the cell wide enough.
 */
const escapeHtml = (text: string) => {
  const wide = (text.match(NON_ASCII) ?? []).length

  return (
    text
      .replace(HTML_SPECIAL_CHAR, (char) => HTML_ESCAPE.get(char) ?? char)
      .replace(CONTROL_CHARS, ' ') + ' '.repeat(wide)
  )
}

const truncate = (text: string) =>
  text.length > MAX_TEXT_LENGTH
    ? `${text.slice(0, MAX_TEXT_LENGTH - ELLIPSIS.length)}${ELLIPSIS}`
    : text

const listActions = (fk: ForeignKey) => [
  ...(fk.onDelete === ACTION.NO_ACTION ? [] : [`ON DELETE ${fk.onDelete}`]),
  ...(fk.onUpdate === ACTION.NO_ACTION ? [] : [`ON UPDATE ${fk.onUpdate}`]),
]

const drawTable = (node: TableNode) => {
  const { table, diff, rows, visible } = node
  const tableStatus =
    diff?.status === STATUS.ADDED || diff?.status === STATUS.REMOVED ? diff.status : undefined
  // A renamed table has a yellow header that shows the old and the new name.
  const headStatus = tableStatus ?? (diff?.renamedFrom ? STATUS.CHANGED : undefined)
  const header = headStatus ? COLORS[headStatus].fill : diff ? HEADER : MUTED.header
  const border = tableStatus ? COLORS[tableStatus].line : diff ? BORDER : MUTED.border
  const mark = headStatus ? `${COLORS[headStatus].mark} ` : ''
  const title = diff?.renamedFrom ? `${diff.renamedFrom} → ${table.name}` : table.name
  const hidden = rows.length - visible.size

  const lines = [
    `<TR><TD COLSPAN="4" BGCOLOR="${header}" ALIGN="CENTER">${drawFont(`<B>${escapeHtml(mark + title)}</B>`, diff ? TEXT : undefined)}</TD></TR>`,
    ...rows.flatMap((row, i) => (visible.has(i) ? [drawRow(node, row, i)] : [])),
    ...(hidden > 0
      ? [
          `<TR><TD COLSPAN="4" ALIGN="LEFT"><FONT POINT-SIZE="9"><I>+${hidden} unchanged column${hidden > 1 ? 's' : ''}</I></FONT></TD></TR>`,
        ]
      : []),
    ...drawFooter(node),
  ]

  return (
    `<TABLE BORDER="1" CELLBORDER="0" CELLSPACING="0" CELLPADDING="4" BGCOLOR="white" COLOR="${border}">` +
    lines.join('') +
    '</TABLE>'
  )
}

const drawRow = ({ labelsBefore, labelsAfter }: TableNode, row: Row, i: number) => {
  const status = row.diff?.status
  const color = status ? TEXT : undefined
  const background = status ? ` BGCOLOR="${COLORS[status].fill}"` : ''
  const joinLabels = (labels: KeyLabels | null) =>
    (labels?.columns.get(nameKey(row.name)) ?? []).join(' ')
  const keysBefore = row.before ? joinLabels(labelsBefore) : ''
  const keysAfter = row.after ? joinLabels(labelsAfter) : ''
  // The markers can stay the same while the key changed (FK1 grew from one to two
  // columns); then the yellow row alone shows it.
  const keys =
    row.diff?.changed.keys && keysBefore !== keysAfter
      ? `${keysBefore || EMPTY_MARK} → ${keysAfter || EMPTY_MARK}`
      : row.after
        ? keysAfter
        : keysBefore
  const name = row.current.pk > 0 ? `<B>${escapeHtml(row.name)}</B>` : escapeHtml(row.name)

  return (
    '<TR>' +
    `<TD${background} ALIGN="CENTER" WIDTH="14" PORT="c${i}w">${drawFont(escapeHtml(status ? COLORS[status].mark : ''), color)}</TD>` +
    `<TD${background} ALIGN="LEFT">${drawFont(escapeHtml(keys), color)}</TD>` +
    `<TD${background} ALIGN="LEFT">${drawFont(name, color)}</TD>` +
    `<TD${background} ALIGN="LEFT" PORT="c${i}e">${drawFont(describeAttributes(row), color)}</TD>` +
    '</TR>'
  )
}

/**
 * Rows under the columns: referential actions of foreign keys, indexes that
 * were added or removed, and the changes of relationships.
 */
const drawFooter = ({ before, after, diff, labelsBefore, labelsAfter }: TableNode) => {
  const tableStatus = diff?.status
  // One row per foreign key whose relationship changed, or that has
  // referential actions: what the line means and what changed.
  const removedForeignKeys = (diff?.relations.removed ?? []).flatMap((fk) => {
    if (tableStatus === STATUS.REMOVED && listActions(fk).length === 0) {
      return []
    }
    const name = pickLabel(labelsBefore?.foreignKeys, before?.foreignKeys, fk)

    return [
      drawFooterRow([`${name} → ${fk.refTable}`, ...listActions(fk)].join(' '), STATUS.REMOVED),
    ]
  })
  const currentForeignKeys = (after?.foreignKeys ?? []).flatMap((fk) => {
    const name = `${pickLabel(labelsAfter?.foreignKeys, after?.foreignKeys, fk)} → ${fk.refTable}`
    const change = diff?.relations.changed.find((relation) => relation.after === fk)
    if (change) {
      return [drawFooterRow(`${name}: ${change.what.join('; ')}`, STATUS.CHANGED)]
    }
    const hasActions = listActions(fk).length > 0
    if (diff?.relations.added.includes(fk)) {
      return tableStatus !== STATUS.ADDED || hasActions
        ? [drawFooterRow([name, ...listActions(fk)].join(' '), STATUS.ADDED)]
        : []
    }

    return hasActions ? [drawFooterRow([name, ...listActions(fk)].join(' '), undefined)] : []
  })
  const removedIndexes =
    tableStatus === STATUS.REMOVED
      ? []
      : (diff?.indexes.removed ?? []).map((index) => {
          const name = pickLabel(labelsBefore?.indexes, before?.indexes, index)

          return drawFooterRow(`${name} ${describeKeys(index)}`, STATUS.REMOVED)
        })
  const currentIndexes = (after?.indexes ?? []).flatMap((index) => {
    const text = `${pickLabel(labelsAfter?.indexes, after?.indexes, index)} ${describeKeys(index)}`
    if (diff?.indexes.added.includes(index)) {
      return tableStatus === STATUS.ADDED ? [] : [drawFooterRow(text, STATUS.ADDED)]
    }
    // Partial and expression indexes need their text: the "*" or the
    // expression is not visible on the column rows.
    return index.partial || !index.columns ? [drawFooterRow(text, undefined)] : []
  })

  return [...removedForeignKeys, ...currentForeignKeys, ...removedIndexes, ...currentIndexes]
}

/** The label of an item, found by its place in the table's list. */
const pickLabel = <T>(
  labels: readonly string[] | undefined,
  items: readonly T[] | undefined,
  item: T,
) => labels?.[items?.indexOf(item) ?? -1] ?? ''

const drawFooterRow = (text: string, status: Status | undefined) => {
  const background = status ? ` BGCOLOR="${COLORS[status].fill}"` : ''
  const mark = status ? `${COLORS[status].mark} ` : ''

  return `<TR><TD COLSPAN="4"${background} ALIGN="LEFT">${drawFont(drawSmall(mark + text), status ? TEXT : undefined)}</TD></TR>`
}

const describeKeys = (index: Index) =>
  `(${index.keys})${index.where ? ` WHERE ${index.where}` : ''}`

/**
 * Type with "?" when NULL is allowed, and the default; for a changed column,
 * each part that differs is written as "old → new".
 */
const describeAttributes = ({ diff, before, after, current }: Row) => {
  if (diff?.status !== STATUS.CHANGED || !before || !after) {
    return [...describeType(current), ...describeDefault(current)].join(' ')
  }
  const { changed } = diff
  const typePart =
    changed.type || changed.notNull
      ? [escapeHtml(`${toTypeText(before) || EMPTY_MARK} → ${toTypeText(after) || EMPTY_MARK}`)]
      : describeType(after)
  const defaultPart = changed.default
    ? [drawSmall(`DEFAULT ${before.default ?? EMPTY_MARK} → ${after.default ?? EMPTY_MARK}`)]
    : describeDefault(after)

  return [...typePart, ...defaultPart].join(' ')
}

const toTypeText = (column: Column) => `${column.type}${column.notNull ? '' : '?'}`

const describeType = (column: Column) =>
  toTypeText(column) ? [escapeHtml(toTypeText(column))] : []

const describeDefault = (column: Column) =>
  column.default === null ? [] : [drawSmall(`DEFAULT ${column.default}`)]

const drawSmall = (text: string) => `<FONT POINT-SIZE="9">${escapeHtml(truncate(text))}</FONT>`

/**
 * Wraps content in a FONT element. Graphviz rejects empty elements, so empty
 * content is returned as is.
 */
const drawFont = (html: string, color: string | undefined) =>
  !html || !color ? html : `<FONT COLOR="${color}">${html}</FONT>`
