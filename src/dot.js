import { relationEnds, SYMBOLS, SYMBOL_LABELS } from './cardinality.js';
import { columnKeys, relationKey } from './diff.js';
import { eqName, findTable } from './schema.js';

export const COLORS = Object.freeze({
  removed: { fill: '#ffd7d5', line: '#cf222e', mark: '-', label: 'removed' },
  added: { fill: '#d2f4d9', line: '#1a7f37', mark: '+', label: 'added' },
  changed: { fill: '#fff0a8', line: '#bf8700', mark: '~', label: 'changed (type, key or reference)' },
});
const HEADER_FILL = '#dde3ea';
const LINE = '#57606a';
const FONT = 'Helvetica'; // Rendered with Liberation Sans, which has the same metrics.
const MAX_DEFAULT_LENGTH = 24;

/** Statuses that are highlighted on each side. */
export const SIDE_STATUSES = Object.freeze({
  before: ['removed', 'changed'],
  after: ['added', 'changed'],
});

/**
 * Escapes text for a Graphviz HTML-like label.
 * @param {string} text
 */
export function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/[\u0000-\u001f\u007f]/g, ' ');
}

/**
 * Escapes text for a double-quoted DOT string.
 * @param {string} text
 */
export function escapeDotString(text) {
  return String(text)
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/[\u0000-\u001f\u007f]/g, ' ');
}

/**
 * Builds the DOT source of one side's diagram.
 *
 * @param {object} args
 * @param {import('./schema.js').Schema} args.schema    The schema of this side.
 * @param {import('./diff.js').SchemaDiff} args.diff
 * @param {Set<string>} args.selected                   Lower-cased names of the tables to draw.
 * @param {'before'|'after'} args.side
 * @param {string} args.title
 * @param {number} [args.omitted]                       Number of tables left out by the limit.
 * @returns {string}
 */
export function buildDot({ schema, diff, selected, side, title, omitted = 0 }) {
  const highlight = new Set(SIDE_STATUSES[side]);
  /** @param {string|undefined} status */
  const shown = (status) => (status && highlight.has(status) ? status : undefined);

  const tables = [...schema.tables.values()].filter((t) => selected.has(t.name.toLowerCase()));
  /** @type {Map<string, string>} */
  const ids = new Map(tables.map((t, i) => [t.name.toLowerCase(), `t${i}`]));

  const lines = [];
  lines.push('digraph er {');
  let label = title;
  if (omitted > 0) label += `\n(${omitted} more table${omitted === 1 ? '' : 's'} not shown)`;
  lines.push(
    `  graph [rankdir=LR, fontname="${FONT}", fontsize=16, labelloc=t, labeljust=l, ` +
      `nodesep=0.5, ranksep=1.1, pad=0.3, bgcolor="white", label="${escapeDotString(label)}"];`,
  );
  lines.push(`  node [shape=plain, fontname="${FONT}", fontsize=11];`);
  lines.push(`  edge [dir=both, color="${LINE}", arrowsize=0.9, penwidth=1.2];`);

  for (const t of tables) {
    const td = diff.tables.get(t.name.toLowerCase());
    lines.push(`  ${ids.get(t.name.toLowerCase())} [label=<${tableLabel(t, td, shown)}>];`);
  }
  if (tables.length === 0) {
    lines.push('  empty [shape=box, style="rounded,dashed", color="#8c959f", fontcolor="#57606a", label="(no tables)"];');
  }

  for (const t of tables) {
    const td = diff.tables.get(t.name.toLowerCase());
    for (const fk of t.foreignKeys) {
      const parent = findTable(schema.tables, fk.refTable);
      if (!parent || !selected.has(parent.name.toLowerCase())) continue;
      const ends = relationEnds(t, fk);
      const status = shown(td?.relations.get(relationKey(fk)));
      // With rankdir=LR the child is laid out left of its parent, so the edge
      // leaves the child's row on the right and enters the parent's row on the left.
      const from = `${ids.get(t.name.toLowerCase())}:${port(t, fk.columns[0], 'e')}:e`;
      const to = `${ids.get(parent.name.toLowerCase())}:${port(parent, fk.refColumns[0], 'w')}:w`;
      const attrs = [`arrowtail=${SYMBOLS[ends.child]}`, `arrowhead=${SYMBOLS[ends.parent]}`];
      if (status) attrs.push(`color="${COLORS[status].line}"`, 'penwidth=2.6');
      lines.push(`  ${from} -> ${to} [${attrs.join(', ')}];`);
    }
  }

  lines.push(...legend(side));
  lines.push('}');
  return lines.join('\n') + '\n';
}

/**
 * Each row has a port on its first cell (w) and its last cell (e), so edges
 * end at the table's border instead of on top of the text.
 * @param {import('./schema.js').Table} table
 * @param {string} column
 * @param {'w'|'e'} side
 */
function port(table, column, side) {
  const i = table.columns.findIndex((c) => eqName(c.name, column ?? ''));
  return `"c${i < 0 ? 0 : i}${side}"`;
}

/**
 * @param {import('./schema.js').Table} t
 * @param {import('./diff.js').TableDiff|undefined} td
 * @param {(s: string|undefined) => string|undefined} shown
 */
function tableLabel(t, td, shown) {
  const tableStatus = shown(td?.status === 'added' || td?.status === 'removed' ? td.status : undefined);
  const headerFill = tableStatus ? COLORS[tableStatus].fill : HEADER_FILL;
  const headerMark = tableStatus ? `${COLORS[tableStatus].mark} ` : '';
  const rows = [];
  rows.push(
    `<TR><TD COLSPAN="4" BGCOLOR="${headerFill}" ALIGN="CENTER">` +
      `<B>${escapeHtml(headerMark + t.name)}</B></TD></TR>`,
  );
  t.columns.forEach((c, i) => {
    const status = shown(td?.columns.get(c.name.toLowerCase()));
    const bg = status ? ` BGCOLOR="${COLORS[status].fill}"` : '';
    const keys = columnKeys(t, c);
    const badges = [keys.pk ? 'PK' : '', keys.refs.length > 0 ? 'FK' : '', keys.uk ? 'UK' : '']
      .filter(Boolean)
      .join(' ');
    const constraints = [];
    if (c.notNull) constraints.push('NOT NULL');
    if (c.default != null) constraints.push(`DEFAULT ${truncate(c.default, MAX_DEFAULT_LENGTH)}`);
    const name = keys.pk ? `<B>${escapeHtml(c.name)}</B>` : escapeHtml(c.name);
    const mark = status ? COLORS[status].mark : '';
    rows.push(
      '<TR>' +
        `<TD${bg} ALIGN="CENTER" WIDTH="14" PORT="c${i}w">${escapeHtml(mark)}</TD>` +
        `<TD${bg} ALIGN="LEFT">${escapeHtml(badges)}</TD>` +
        `<TD${bg} ALIGN="LEFT">${name}</TD>` +
        `<TD${bg} ALIGN="LEFT" PORT="c${i}e">${typeCell(c.type, constraints)}</TD>` +
        '</TR>',
    );
  });
  const border = tableStatus ? COLORS[tableStatus].line : LINE;
  return (
    `<TABLE BORDER="1" CELLBORDER="0" CELLSPACING="0" CELLPADDING="4" COLOR="${border}">` +
    rows.join('') +
    '</TABLE>'
  );
}

/** @param {'before'|'after'} side */
function legend(side) {
  const lines = [];
  lines.push('  subgraph cluster_legend {');
  lines.push(`    label="Legend"; fontsize=12; style="rounded"; color="#8c959f";`);
  const swatches = SIDE_STATUSES[side]
    .map(
      (s) =>
        `<TR><TD BGCOLOR="${COLORS[s].fill}" WIDTH="18">${escapeHtml(COLORS[s].mark)}</TD>` +
        `<TD ALIGN="LEFT">${escapeHtml(COLORS[s].label)}</TD></TR>`,
    )
    .join('');
  const keys =
    '<TR><TD COLSPAN="2" ALIGN="LEFT"><FONT POINT-SIZE="9">PK primary key, FK foreign key, UK unique</FONT></TD></TR>';
  lines.push(
    `    legend_colors [label=<<TABLE BORDER="0" CELLBORDER="1" CELLSPACING="2" CELLPADDING="3">${swatches}${keys}</TABLE>>];`,
  );
  /** @type {(keyof typeof SYMBOLS)[]} */
  // Declared bottom-up: dot stacks same-rank nodes of an LR graph upwards.
  const order = ['zeroOrMore', 'oneOrMore', 'zeroOrOne', 'one'];
  order.forEach((sym, i) => {
    lines.push(`    legend_l${i} [shape=plaintext, fontsize=10, label="${SYMBOL_LABELS[sym]}"];`);
    lines.push(`    legend_r${i} [shape=box, label="", width=0.12, height=0.3, style=filled, fillcolor="#d0d7de", color="${LINE}"];`);
    lines.push(`    legend_l${i} -> legend_r${i} [dir=forward, arrowhead=${SYMBOLS[sym]}, minlen=1];`);
  });
  lines.push('  }');
  return lines;
}

/**
 * @param {string} type
 * @param {string[]} constraints
 */
function typeCell(type, constraints) {
  // Graphviz rejects empty elements, so only emit what has content.
  const parts = [];
  if (type) parts.push(escapeHtml(type));
  if (constraints.length > 0) {
    parts.push(`<FONT POINT-SIZE="9" COLOR="#57606a">${escapeHtml(constraints.join(' '))}</FONT>`);
  }
  return parts.join(' ');
}

/**
 * @param {string} text
 * @param {number} max
 */
function truncate(text, max) {
  return text.length > max ? `${text.slice(0, max - 3)}...` : text;
}
