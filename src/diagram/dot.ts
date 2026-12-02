import { deriveRelationEnds } from '../diff/cardinality.ts'
import { EMPTY_MARK, STATUS } from '../diff/const.ts'
import { describeIndexKeys, formatIndexParts } from '../diff/diff.ts'
import type { Status, TableDiff } from '../diff/type.ts'
import { ACTION } from '../schema/const.ts'
import { compareNames, createNameRules } from '../schema/name.ts'
import type { Column, ForeignKey, Index, NameRules, Schema, Table } from '../schema/type.ts'
import { escapeHtml } from '../utils/escapeHtml.ts'
import {
  ARROW,
  BORDER,
  COLLAPSE_ABOVE,
  COLORS,
  CONTROL_CHARS,
  DOT_ESCAPE,
  DOT_SPECIAL_CHAR,
  ELLIPSIS,
  FONT,
  FOOTER_INDENT,
  FOOTER_RULE_WIDTH,
  HEADER,
  KEY_CHANGE_TEXT,
  KEY_LABEL,
  KEY_ORDER,
  MAX_DEFAULT_LENGTH,
  MAX_FOOTER_LINE_LENGTH,
  MAX_JOINED_FOOTER_LINES,
  MAX_TEXT_LENGTH,
  MIN_COLLAPSED,
  MUTED,
  NON_ASCII,
  ROW_FONT_SIZE,
  SMALL_FONT_SIZE,
  SYMBOL,
  TEXT,
} from './const.ts'
import { buildKeyLabels, toIndexLabel } from './keyLabels.ts'
import type { DotOptions, EdgePlan, KeyLabels, KeyMark, Row, TableNode } from './type.ts'

/**
 * Builds the DOT source of one diagram that overlays the schema before and
 * after the change, in crow's foot notation: lines connect tables and show
 * the cardinality; the PK / FK / UQ / IX markers in the boxes show which
 * columns take part.
 *
 * Tables point up to the tables they reference. A change to a relationship is only written under the child table's columns,
 * not on the line.
 */
export const buildDot = ({ before, after, diff, selected, title, collapse }: DotOptions) => {
  const names = createNameRules(after.dialect)
  const nodes = buildNodes(after, diff.tables, selected, collapse, names)
  const nodeList = [...nodes.values()]
  const plans = nodeList.flatMap((node) => planEdges(node, before, after))
  // Unchanged relationships first; with outputorder=edgesfirst all lines go behind the boxes.
  const unchanged = plans.filter((plan) => plan.status === undefined)
  const changed = plans.filter((plan) => plan.status !== undefined)
  const lines = [
    'digraph er {',
    `  graph [rankdir=TB, splines=spline, outputorder=edgesfirst, ` +
      `nodesep=0.5, ranksep=1.1, pad=0.3, bgcolor="white", fontname="${FONT}", fontsize=16, labelloc=t, labeljust=l, ` +
      `label="${escapeDotString(title)}"];`,
    `  node [shape=plain, fontname="${FONT}", fontsize=${ROW_FONT_SIZE}, fontcolor="${MUTED.text}"];`,
    `  edge [dir=both, color="${MUTED.line}", arrowsize=0.9, penwidth=1.2, fontname="${FONT}"];`,
    ...nodeList.map((node) => `  ${node.id} [label=<${drawTable(node, names)}>];`),
    ...(nodes.size === 0
      ? [
          `  empty [shape=box, style="rounded,dashed", color="${MUTED.border}", label="(no tables)"];`,
        ]
      : []),
    ...[...unchanged, ...changed].flatMap((plan) => drawEdge(plan, nodes, names) ?? []),
    '}',
  ]

  return `${lines.join('\n')}\n`
}

const escapeDotString = (text: string) =>
  text.replace(DOT_SPECIAL_CHAR, (char) => DOT_ESCAPE.get(char) ?? char).replace(CONTROL_CHARS, ' ')

const buildNodes = (
  after: Schema,
  tableDiffs: Map<string, TableDiff>,
  selected: ReadonlySet<string>,
  collapse: boolean,
  names: NameRules,
) => {
  const changed = [...tableDiffs].map(([key, diff]) => ({
    key,
    before: diff.before,
    after: diff.after,
    diff,
  }))
  // A table the diff does not list is the same on both sides.
  const unchanged = [...after.tables.values()]
    .map((table) => ({
      key: names.toKey(table.name),
      before: table,
      after: table,
      diff: undefined,
    }))
    .filter((version) => !tableDiffs.has(version.key))
  const versions = [...changed, ...unchanged]
    .filter((version) => selected.has(version.key))
    .sort((a, b) => compareNames(a.key, b.key))

  return new Map(
    versions.flatMap(({ key, before, after, diff }, i): [string, TableNode][] => {
      const table = after ?? before
      if (!table) {
        return []
      }
      const labelsBefore = before ? buildKeyLabels(before, names) : null
      const labelsAfter = after ? buildKeyLabels(after, names) : null
      const rows = mergeColumns(table, diff, names)

      return [
        [
          key,
          {
            table,
            before,
            after,
            diff,
            rows,
            visible: listVisibleRows(rows, diff, labelsBefore, labelsAfter, collapse, names),
            labelsBefore,
            labelsAfter,
            id: `t${i}`,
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
const mergeColumns = (table: Table, tableDiff: TableDiff | undefined, names: NameRules) => {
  const toRow = (column: Column): Row => {
    const diff = tableDiff?.columns.get(names.toKey(column.name))

    // A column the diff does not list is the same on both sides.
    return {
      name: column.name,
      current: column,
      diff,
      before: diff ? diff.before : column,
      after: diff ? diff.after : column,
    }
  }
  const rows = table.columns.map(toRow)
  if (!tableDiff?.before || !tableDiff.after) {
    return rows
  }

  return tableDiff.before.columns.reduce(
    (merged, column) => {
      const index = merged.rows.findIndex((row) => names.isSame(row.name, column.name))
      if (index >= 0) {
        return { rows: merged.rows, previous: index }
      }

      return {
        rows: merged.rows.toSpliced(merged.previous + 1, 0, toRow(column)),
        previous: merged.previous + 1,
      }
    },
    { rows, previous: -1 },
  ).rows
}

/**
 * A table the diff does not list is only context for relations, so it collapses at any
 * size. A changed table collapses only when it is wide.
 */
const listVisibleRows = (
  rows: readonly Row[],
  tableDiff: TableDiff | undefined,
  labelsBefore: KeyLabels | null,
  labelsAfter: KeyLabels | null,
  collapse: boolean,
  names: NameRules,
) => {
  const all = new Set(rows.map((_, i) => i))
  if (!collapse || (tableDiff && rows.length <= COLLAPSE_ABOVE)) {
    return all
  }
  const isKey = (marks: readonly KeyMark[] | undefined) =>
    (marks ?? []).some((mark) => mark.kind !== KEY_LABEL.INDEX)
  const keep = new Set(
    rows.flatMap((row, i) => {
      const key = names.toKey(row.name)
      const isShown =
        row.diff || isKey(labelsBefore?.columns.get(key)) || isKey(labelsAfter?.columns.get(key))

      return isShown ? [i] : []
    }),
  )

  return rows.length - keep.size >= MIN_COLLAPSED ? keep : all
}

const planEdges = (child: TableNode, before: Schema, after: Schema): EdgePlan[] => [
  ...(child.before ? planRemovedEdges(child, child.before, before) : []),
  ...(child.after ? planCurrentEdges(child, child.after, after) : []),
]

const planRemovedEdges = (child: TableNode, table: Table, schema: Schema) =>
  (child.diff?.relations.removed ?? []).map(
    (fk): EdgePlan => ({
      child,
      schema,
      table,
      fk,
      status: STATUS.REMOVED,
    }),
  )

const planCurrentEdges = (child: TableNode, table: Table, schema: Schema) =>
  table.foreignKeys.map((fk): EdgePlan => {
    const isChanged =
      child.diff?.relations.changed.some((relation) => relation.after === fk) ||
      child.diff?.relations.moved.some((move) => move.after === fk)
    if (isChanged) {
      return {
        child,
        schema,
        table,
        fk,
        status: STATUS.CHANGED,
      }
    }

    const isAdded = child.diff?.relations.added.includes(fk)

    return {
      child,
      schema,
      table,
      fk,
      status: isAdded ? STATUS.ADDED : undefined,
    }
  })

/**
 * One line, or null when the table it points at is not drawn. A relationship that
 * changed is a coloured line: dashed red (old) and green (new) when it points at
 * another table, one amber line when it still connects the same two tables or
 * moved to a parent that leads back to the old one.
 */
const drawEdge = (
  { child, schema, table, fk, status }: EdgePlan,
  nodes: Map<string, TableNode>,
  names: NameRules,
) => {
  const parentTable = names.findTable(schema.tables, fk.refTable)
  const parent = parentTable && nodes.get(names.toKey(parentTable.name))
  if (!parent) {
    return null
  }
  const ends = deriveRelationEnds(table, fk, names)
  const tail = `arrowtail=${SYMBOL[ends.child]}`
  const head = `arrowhead=${SYMBOL[ends.parent]}`
  if (!status) {
    return `  ${child.id} -> ${parent.id} [${tail}, ${head}];`
  }
  // The columns of the foreign key; a removed line has its old ones. A label, unlike a
  // tail or external label, gets room of its own in the layout.
  const [column, ...otherColumns] = fk.columns
  const style = [
    `color="${COLORS[status].line}"`,
    'penwidth=2.2',
    ...(status === STATUS.REMOVED ? ['style=dashed'] : []),
    `label="${escapeDotString(otherColumns.length > 0 ? `(${fk.columns.join(', ')})` : (column ?? ''))}"`,
    `fontcolor="${COLORS[status].line}"`,
    `fontsize=${ROW_FONT_SIZE}`,
  ].join(', ')

  return `  ${child.id} -> ${parent.id} [${tail}, ${head}, ${style}];`
}

/**
 * Escapes text for a Graphviz HTML-like label. Graphviz has no width for
 * characters outside ASCII and counts each as a space, so a space is added
 * for each of them to keep the cell wide enough.
 */
const escapeLabel = (text: string) => {
  const wide = (text.match(NON_ASCII) ?? []).length

  return escapeHtml(text).replace(CONTROL_CHARS, ' ') + ' '.repeat(wide)
}

// Cut by code points: slicing UTF-16 units could leave half of a surrogate pair.
const truncate = (text: string, max = MAX_TEXT_LENGTH) => {
  const chars = [...text]

  return chars.length > max ? `${chars.slice(0, max - ELLIPSIS.length).join('')}${ELLIPSIS}` : text
}

const listActions = (fk: ForeignKey) => [
  ...(fk.onDelete === ACTION.NO_ACTION ? [] : [`ON DELETE ${fk.onDelete}`]),
  ...(fk.onUpdate === ACTION.NO_ACTION ? [] : [`ON UPDATE ${fk.onUpdate}`]),
]

const drawTable = (node: TableNode, names: NameRules) => {
  const { table, diff, rows, visible } = node
  const tableStatus =
    diff?.status === STATUS.ADDED || diff?.status === STATUS.REMOVED ? diff.status : undefined
  const headStatus = tableStatus ?? (diff?.renamedFrom ? STATUS.CHANGED : undefined)
  const header = headStatus ? COLORS[headStatus].fill : diff ? HEADER : MUTED.header
  const border = tableStatus ? COLORS[tableStatus].line : diff ? BORDER : MUTED.border
  const mark = headStatus ? `${COLORS[headStatus].mark} ` : ''
  const title = diff?.renamedFrom ? `${table.name} (renamed from ${diff.renamedFrom})` : table.name
  const hidden = rows.length - visible.size
  const footer = drawFooter(node, names)

  const lines = [
    `<TR><TD COLSPAN="4" BGCOLOR="${header}" ALIGN="CENTER">${drawFont(`<B>${escapeLabel(mark + title)}</B>`, diff ? TEXT : undefined)}</TD></TR>`,
    ...rows.flatMap((row, i) => (visible.has(i) ? [drawRow(node, row, i, names)] : [])),
    ...(hidden > 0
      ? [
          `<TR><TD COLSPAN="4" ALIGN="LEFT"><FONT POINT-SIZE="${SMALL_FONT_SIZE}"><I>+${hidden} unchanged column${hidden > 1 ? 's' : ''}</I></FONT></TD></TR>`,
        ]
      : []),
    ...(footer.length > 0
      ? [
          `<TR><TD COLSPAN="4" HEIGHT="${FOOTER_RULE_WIDTH}" CELLPADDING="0" BGCOLOR="${border}"></TD></TR>`,
          ...footer,
        ]
      : []),
  ]

  return (
    `<TABLE BORDER="1" CELLBORDER="0" CELLSPACING="0" CELLPADDING="4" BGCOLOR="white" COLOR="${border}">` +
    lines.join('') +
    '</TABLE>'
  )
}

const drawRow = (
  { labelsBefore, labelsAfter }: TableNode,
  row: Row,
  i: number,
  names: NameRules,
) => {
  const status = row.diff?.status
  const color = status ? TEXT : undefined
  const background = status ? ` BGCOLOR="${COLORS[status].fill}"` : ''
  const listMarks = (labels: KeyLabels | null) => labels?.columns.get(names.toKey(row.name)) ?? []
  const keys =
    status === STATUS.CHANGED
      ? drawKeyChanges(listMarks(labelsBefore), listMarks(labelsAfter))
      : escapeLabel(listLabels(listMarks(row.after ? labelsAfter : labelsBefore)).join(' '))
  const renamedFrom = row.diff?.changed.name ? row.diff.before?.renamedFrom : undefined
  const label = renamedFrom ? `${row.name} (renamed from ${renamedFrom})` : row.name
  const name = row.current.pk > 0 ? `<B>${escapeLabel(label)}</B>` : escapeLabel(label)

  return (
    '<TR>' +
    `<TD${background} ALIGN="CENTER" WIDTH="14" PORT="c${i}w">${drawFont(escapeLabel(status ? COLORS[status].mark : ''), color)}</TD>` +
    `<TD${background} ALIGN="LEFT">${drawFont(keys, color)}</TD>` +
    `<TD${background} ALIGN="LEFT">${drawFont(name, color)}</TD>` +
    `<TD${background} ALIGN="LEFT" PORT="c${i}e">${drawFont(describeAttributes(row), color)}</TD>` +
    '</TR>'
  )
}

/** Each marker once, in the order of KEY_ORDER: PK, FK, UQ, UQ*, IX, IX*. */
const listLabels = (marks: readonly KeyMark[]) =>
  [...new Map(marks.map((mark) => [mark.label, mark.kind]))]
    .toSorted(
      ([labelA, kindA], [labelB, kindB]) =>
        KEY_ORDER.indexOf(kindA) - KEY_ORDER.indexOf(kindB) || labelA.localeCompare(labelB),
    )
    .map(([label]) => label)

/**
 * The markers of both versions of a changed column, with keys matched by what they
 * are. Per marker: plain when a key with it stays, `-` in dark red when one was
 * lost, `+` in dark green when one was gained, so an amber row always shows what
 * changed in its keys, at most as `FK -FK +FK`, also without colour. The rows
 * under the columns say which keys changed.
 */
const drawKeyChanges = (marksBefore: readonly KeyMark[], marksAfter: readonly KeyMark[]) =>
  listLabels([...marksBefore, ...marksAfter])
    .flatMap((label) => {
      const before = marksBefore.filter((mark) => mark.label === label)
      const after = marksAfter.filter((mark) => mark.label === label)
      // Each old key keeps at most one new key of the same meaning, so a key that was
      // there twice and is now there once counts as lost.
      const kept = before.reduce((matched, mark) => {
        const match = after.find((other) => other.meaning === mark.meaning && !matched.has(other))

        return match ? new Set(matched).add(match) : matched
      }, new Set<KeyMark>())
      const text = escapeLabel(label)
      const lost = escapeLabel(`${COLORS[STATUS.REMOVED].mark}${label}`)
      const gained = escapeLabel(`${COLORS[STATUS.ADDED].mark}${label}`)

      return [
        ...(kept.size > 0 ? [text] : []),
        ...(before.length > kept.size ? [drawFont(lost, KEY_CHANGE_TEXT[STATUS.REMOVED])] : []),
        ...(after.length > kept.size ? [drawFont(gained, KEY_CHANGE_TEXT[STATUS.ADDED])] : []),
      ]
    })
    .join(' ')

const drawFooter = ({ before, after, diff }: TableNode, names: NameRules) => {
  const tableStatus = diff?.status
  // One row per foreign key whose relationship changed, or that has
  // referential actions: what the line means and what changed.
  const removedForeignKeys = (diff?.relations.removed ?? []).flatMap((fk) => {
    if (tableStatus === STATUS.REMOVED && listActions(fk).length === 0) {
      return []
    }
    return [drawFooterRow(listForeignKeyLines(fk), STATUS.REMOVED)]
  })
  const currentForeignKeys = (after?.foreignKeys ?? []).flatMap((fk) => {
    const name = nameForeignKey(fk)
    const change = diff?.relations.changed.find((relation) => relation.after === fk)
    if (change) {
      return [
        drawFooterRow(
          fitLines(`${name}: ${change.what.join('; ')}`, [name, ...change.what]),
          STATUS.CHANGED,
        ),
      ]
    }

    const move = diff?.relations.moved.find((relation) => relation.after === fk)
    if (move) {
      const moved = `moved from ${move.before.refTable}`

      return [drawFooterRow(fitLines(`${name}: ${moved}`, [name, moved]), STATUS.CHANGED)]
    }

    const hasActions = listActions(fk).length > 0
    if (diff?.relations.added.includes(fk)) {
      return tableStatus !== STATUS.ADDED || hasActions
        ? [drawFooterRow(listForeignKeyLines(fk), STATUS.ADDED)]
        : []
    }

    return hasActions ? [drawFooterRow(listForeignKeyLines(fk), undefined)] : []
  })
  // A paired index is one amber row instead of a red and a green one.
  const changedIndexes = diff?.indexes.changed ?? []
  const removedIndexes =
    tableStatus === STATUS.REMOVED
      ? []
      : (diff?.indexes.removed ?? [])
          .filter((index) => !changedIndexes.some((change) => change.before === index))
          .map((index) => drawFooterRow(listIndexLines(index, names), STATUS.REMOVED))
  const currentIndexes = (after?.indexes ?? []).flatMap((index) => {
    const change = changedIndexes.find((candidate) => candidate.after === index)
    // The columns tell the index apart, unless they are what stayed the same.
    if (change) {
      const { keys } = formatIndexParts(index, names)
      const name =
        formatIndexParts(change.before, names).keys === keys
          ? `${toIndexLabel(index)} (${keys})`
          : toIndexLabel(index)

      return [
        drawFooterRow(
          fitLines(`${name}: ${change.what.join('; ')}`, [name, ...change.what]),
          STATUS.CHANGED,
        ),
      ]
    }

    const lines = listIndexLines(index, names)
    if (diff?.indexes.added.includes(index)) {
      return tableStatus === STATUS.ADDED ? [] : [drawFooterRow(lines, STATUS.ADDED)]
    }
    // Partial and expression indexes need their text: the "*" or the
    // expression is not visible on the column rows.
    return index.partial || !index.columns ? [drawFooterRow(lines, undefined)] : []
  })

  return [
    ...drawPrimaryKeyRows(before, after, tableStatus, names),
    ...removedForeignKeys,
    ...currentForeignKeys,
    ...removedIndexes,
    ...currentIndexes,
  ]
}

/** A foreign key by its columns and the table it points at: `FK (a, b) to stores`. */
const nameForeignKey = (fk: ForeignKey) =>
  `${KEY_LABEL.FOREIGN_KEY} (${fk.columns.join(', ')}) to ${fk.refTable}`

/**
 * The text of a footer row on one line when it fits and says at most one thing
 * after its name; otherwise the name, then each part on a line of its own.
 */
const fitLines = (oneLine: string, lines: readonly string[]) =>
  lines.length <= MAX_JOINED_FOOTER_LINES && [...oneLine].length <= MAX_TEXT_LENGTH
    ? [oneLine]
    : lines

const listForeignKeyLines = (fk: ForeignKey) =>
  fitLines([nameForeignKey(fk), ...listActions(fk)].join(' '), [
    nameForeignKey(fk),
    ...listActions(fk),
  ])

const listIndexLines = (index: Index, names: NameRules) => {
  const { keys, where } = formatIndexParts(index, names)

  return fitLines(`${toIndexLabel(index)} ${describeIndexKeys(index, names)}`, [
    `${toIndexLabel(index)} (${keys})`,
    ...(where ? [`WHERE ${where}`] : []),
  ])
}

// The key cells mark the primary key per column, so the whole key, in its order,
// is written here when it was added, dropped or moved to other columns. A whole
// table that was added or removed needs no row: its header is colored already.
const drawPrimaryKeyRows = (
  before: Table | null,
  after: Table | null,
  tableStatus: Status | undefined,
  names: NameRules,
) => {
  if (!before || !after || tableStatus === STATUS.ADDED || tableStatus === STATUS.REMOVED) {
    return []
  }

  const listColumns = (table: Table) =>
    table.columns
      .filter((column) => column.pk > 0)
      .sort((a, b) => a.pk - b.pk)
      .map((column) => column.name)
  const columnsBefore = listColumns(before)
  const columnsAfter = listColumns(after)
  const toText = (columns: string[]) => `(${columns.join(', ')})`
  if (columnsBefore.length === 0 && columnsAfter.length === 0) {
    return []
  }

  if (columnsBefore.length === 0) {
    return [drawFooterRow([`PK ${toText(columnsAfter)}`], STATUS.ADDED)]
  }

  if (columnsAfter.length === 0) {
    return [drawFooterRow([`PK ${toText(columnsBefore)}`], STATUS.REMOVED)]
  }

  const toKeys = (columns: string[]) => columns.map(names.toKey).join(',')
  if (toKeys(columnsBefore) === toKeys(columnsAfter)) {
    return []
  }

  const change = `columns ${toText(columnsBefore)} → ${toText(columnsAfter)}`

  return [drawFooterRow(fitLines(`PK: ${change}`, ['PK', change]), STATUS.CHANGED)]
}

/**
 * One footer cell: the first line with the status mark, the others indented under
 * it. A part longer than a line breaks before its arrow, so old and new each get a
 * line; only text that is still too long is cut.
 */
const drawFooterRow = ([first = '', ...rest]: readonly string[], status: Status | undefined) => {
  const background = status ? ` BGCOLOR="${COLORS[status].fill}"` : ''
  const mark = status ? `${COLORS[status].mark} ` : ''
  const lines = [
    mark + first,
    ...rest.flatMap(splitAtArrow).map((line) => `${FOOTER_INDENT}${line}`),
  ]
  const text = lines
    .map((line) => escapeLabel(truncate(line, MAX_FOOTER_LINE_LENGTH)))
    .join('<BR/>')

  return `<TR><TD COLSPAN="4"${background} ALIGN="LEFT" BALIGN="LEFT">${drawFont(`<FONT POINT-SIZE="${SMALL_FONT_SIZE}">${text}</FONT>`, status ? TEXT : undefined)}</TD></TR>`
}

const splitAtArrow = (line: string) => {
  const at = line.indexOf(ARROW)

  return [...line].length <= MAX_TEXT_LENGTH || at < 0
    ? [line]
    : [line.slice(0, at), `${FOOTER_INDENT}${line.slice(at + 1)}`]
}

const describeAttributes = ({ diff, before, after, current }: Row) => {
  if (diff?.status !== STATUS.CHANGED || !before || !after) {
    // Reviewers rarely read the default of a column that did not change.
    return [...describeType(current), ...(diff ? describeDefault(current) : [])].join(' ')
  }
  const { changed } = diff
  const typePart = changed.notNull
    ? [drawNullabilityChange(before, after, changed.type ?? false)]
    : changed.type
      ? [escapeLabel(`${toTypeText(before) || EMPTY_MARK} → ${toTypeText(after) || EMPTY_MARK}`)]
      : describeType(after)
  const defaultPart = changed.default
    ? [drawSmall(`DEFAULT ${shortenDefault(before.default)} → ${shortenDefault(after.default)}`)]
    : describeDefault(after)

  return [...typePart, ...defaultPart].join(' ')
}

/**
 * The type, or its change, then a bold "?" in the colours of the key cell: red when
 * the column became NOT NULL, green when it became nullable.
 */
const drawNullabilityChange = (before: Column, after: Column, isTypeChanged: boolean) => {
  const type = isTypeChanged
    ? `${before.type || EMPTY_MARK} → ${after.type || EMPTY_MARK}`
    : after.type
  const mark = after.notNull
    ? drawFont('?', KEY_CHANGE_TEXT[STATUS.REMOVED])
    : drawFont('?', KEY_CHANGE_TEXT[STATUS.ADDED])
  // The room escapeLabel adds for wide characters goes after the mark.
  const text = escapeLabel(type)
  const label = text.trimEnd()

  return `${label}<B>${mark}</B>${text.slice(label.length)}`
}

const toTypeText = (column: Column) => `${column.type}${column.notNull ? '' : '?'}`

const describeType = (column: Column) =>
  toTypeText(column) ? [escapeLabel(toTypeText(column))] : []

const describeDefault = (column: Column) =>
  column.default === null ? [] : [drawSmall(`DEFAULT ${shortenDefault(column.default)}`)]

// The notes under the diagram keep the full text of a changed default.
const shortenDefault = (value: string | null) =>
  value === null ? EMPTY_MARK : truncate(value, MAX_DEFAULT_LENGTH)

const drawSmall = (text: string) =>
  `<FONT POINT-SIZE="${SMALL_FONT_SIZE}">${escapeLabel(truncate(text))}</FONT>`

/**
 * Wraps content in a FONT element. Graphviz rejects empty elements, so empty
 * content is returned as is.
 */
const drawFont = (html: string, color: string | undefined) =>
  !html || !color ? html : `<FONT COLOR="${color}">${html}</FONT>`
