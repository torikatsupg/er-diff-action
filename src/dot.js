import { relationEnds, SYMBOLS } from './cardinality.js';
import { columnKeys } from './diff.js';
import { eqName, findTable } from './schema.js';

export const COLORS = Object.freeze({
  removed: { fill: '#ffd7d5', line: '#cf222e', mark: '-' },
  added: { fill: '#d2f4d9', line: '#1a7f37', mark: '+' },
  changed: { fill: '#fff0a8', line: '#bf8700', mark: '~' },
});
/** Unchanged things are drawn in muted colours so the changes stand out. */
export const MUTED = Object.freeze({ text: '#8c959f', line: '#c3cad2', border: '#d0d7de', header: '#f6f8fa' });
const TEXT = '#1f2328';
const BORDER = '#57606a';
const HEADER = '#dde3ea';
const FONT = 'Helvetica'; // Rendered with Liberation Sans, which has the same metrics.
const MAX_DEFAULT_LENGTH = 24;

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
 * Like escapeHtml, for "old → new" text. Graphviz has no width for "→" and
 * counts it as a space, so a space per arrow is added at the end to keep the
 * cell wide enough.
 * @param {string} text
 */
function escapeChange(text) {
  const arrows = (String(text).match(/→/g) ?? []).length;
  return escapeHtml(text) + ' '.repeat(arrows);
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
 * @typedef {object} Row
 * @property {string} name
 * @property {import('./diff.js').Status|undefined} status
 * @property {import('./schema.js').Column|null} before
 * @property {import('./schema.js').Column|null} after
 */

/**
 * Merges the columns of both versions of a table: the new order, with removed
 * columns kept next to the column they followed before.
 *
 * @param {import('./schema.js').Table|undefined} b
 * @param {import('./schema.js').Table|undefined} a
 * @param {import('./diff.js').TableDiff|undefined} td
 * @returns {Row[]}
 */
export function mergeColumns(b, a, td) {
  /** @type {Row[]} */
  const rows = (a ?? b).columns.map((c) => ({
    name: c.name,
    status: td?.columns.get(c.name.toLowerCase()),
    before: b?.columns.find((x) => eqName(x.name, c.name)) ?? null,
    after: a?.columns.find((x) => eqName(x.name, c.name)) ?? null,
  }));
  if (a && b) {
    let prev = -1;
    for (const c of b.columns) {
      const i = rows.findIndex((r) => eqName(r.name, c.name));
      if (i >= 0) {
        prev = i;
        continue;
      }
      rows.splice(prev + 1, 0, { name: c.name, status: 'removed', before: c, after: null });
      prev += 1;
    }
  }
  return rows;
}

/**
 * Builds the DOT source of one diagram that overlays the schema before and
 * after the change.
 *
 * @param {object} args
 * @param {import('./schema.js').Schema} args.before
 * @param {import('./schema.js').Schema} args.after
 * @param {import('./diff.js').SchemaDiff} args.diff
 * @param {Set<string>} args.selected   Lower-cased names of the tables to draw.
 * @param {string} args.title
 * @param {number} [args.omitted]       Number of tables left out by the limit.
 * @returns {string}
 */
export function buildDot({ before, after, diff, selected, title, omitted = 0 }) {
  /** @type {Map<string, Node>} */
  const nodes = new Map();
  const names = new Map();
  for (const s of [before, after]) {
    for (const t of s.tables.values()) {
      if (selected.has(t.name.toLowerCase())) names.set(t.name.toLowerCase(), t.name);
    }
  }
  [...names.keys()].sort().forEach((key, i) => {
    const b = findTable(before.tables, names.get(key));
    const a = findTable(after.tables, names.get(key));
    const td = diff.tables.get(key);
    nodes.set(key, { b, a, td, rows: mergeColumns(b, a, td), id: `t${i}` });
  });

  const lines = [];
  lines.push('digraph er {');
  let label = title;
  if (omitted > 0) label += `\n(${omitted} more table${omitted === 1 ? '' : 's'} not shown)`;
  lines.push(
    `  graph [rankdir=LR, fontname="${FONT}", fontsize=16, labelloc=t, labeljust=l, ` +
      `nodesep=0.5, ranksep=1.1, pad=0.3, bgcolor="white", label="${escapeDotString(label)}"];`,
  );
  lines.push(`  node [shape=plain, fontname="${FONT}", fontsize=11, fontcolor="${MUTED.text}"];`);
  lines.push(`  edge [dir=both, color="${MUTED.line}", arrowsize=0.9, penwidth=1.2];`);

  for (const n of nodes.values()) lines.push(`  ${n.id} [label=<${tableLabel(n)}>];`);
  if (nodes.size === 0) {
    lines.push(`  empty [shape=box, style="rounded,dashed", color="${MUTED.border}", label="(no tables)"];`);
  }

  // Unchanged relationships first, so changed ones are drawn on top.
  const unchanged = [];
  const changed = [];
  for (const n of nodes.values()) {
    const removed = n.td?.relations.removed ?? [];
    const added = n.td?.relations.added ?? [];
    for (const fk of removed) changed.push(edge(nodes, before, n, n.b, fk, 'removed'));
    for (const fk of n.a?.foreignKeys ?? []) {
      const status = added.includes(fk) ? 'added' : undefined;
      (status ? changed : unchanged).push(edge(nodes, after, n, n.a, fk, status));
    }
  }
  lines.push(...unchanged.filter(Boolean), ...changed.filter(Boolean));
  lines.push('}');
  return lines.join('\n') + '\n';
}

/**
 * @typedef {object} Node
 * @property {import('./schema.js').Table|undefined} b
 * @property {import('./schema.js').Table|undefined} a
 * @property {import('./diff.js').TableDiff|undefined} td
 * @property {Row[]} rows
 * @property {string} id
 */

/**
 * @param {Map<string, Node>} nodes
 * @param {import('./schema.js').Schema} schema  The version the foreign key belongs to.
 * @param {Node} child
 * @param {import('./schema.js').Table} table
 * @param {import('./schema.js').ForeignKey} fk
 * @param {'added'|'removed'|undefined} status
 */
function edge(nodes, schema, child, table, fk, status) {
  const parentTable = findTable(schema.tables, fk.refTable);
  const parent = parentTable && nodes.get(parentTable.name.toLowerCase());
  if (!parent) return null;
  const ends = relationEnds(table, fk);
  // With rankdir=LR the child is laid out left of its parent, so the edge
  // leaves the child's row on the right and enters the parent's row on the left.
  const from = `${child.id}:${port(child.rows, fk.columns[0], 'e')}:e`;
  const to = `${parent.id}:${port(parent.rows, fk.refColumns[0], 'w')}:w`;
  const attrs = [`arrowtail=${SYMBOLS[ends.child]}`, `arrowhead=${SYMBOLS[ends.parent]}`];
  if (status === 'removed') attrs.push(`color="${COLORS.removed.line}"`, 'style=dashed', 'penwidth=2.2');
  if (status === 'added') attrs.push(`color="${COLORS.added.line}"`, 'penwidth=2.2');
  return `  ${from} -> ${to} [${attrs.join(', ')}];`;
}

/**
 * Each row has a port on its first cell (w) and its last cell (e), so edges
 * end at the table's border instead of on top of the text.
 * @param {Row[]} rows
 * @param {string} column
 * @param {'w'|'e'} side
 */
function port(rows, column, side) {
  const i = rows.findIndex((r) => eqName(r.name, column ?? ''));
  return `"c${i < 0 ? 0 : i}${side}"`;
}

/** @param {Node} n */
function tableLabel({ b, a, td, rows }) {
  const t = a ?? b;
  const tableStatus = td?.status === 'added' || td?.status === 'removed' ? td.status : undefined;
  const header = tableStatus ? COLORS[tableStatus].fill : td ? HEADER : MUTED.header;
  const border = tableStatus ? COLORS[tableStatus].line : td ? BORDER : MUTED.border;
  const mark = tableStatus ? `${COLORS[tableStatus].mark} ` : '';
  const out = [];
  out.push(
    `<TR><TD COLSPAN="4" BGCOLOR="${header}" ALIGN="CENTER">` +
      font(`<B>${escapeHtml(mark + t.name)}</B>`, td ? TEXT : undefined) +
      '</TD></TR>',
  );
  rows.forEach((r, i) => {
    const color = r.status ? TEXT : undefined;
    const bg = r.status ? ` BGCOLOR="${COLORS[r.status].fill}"` : '';
    const col = r.after ?? r.before;
    const bk = r.before && b ? columnKeys(b, r.before) : '';
    const ak = r.after && a ? columnKeys(a, r.after) : '';
    const keys = r.status === 'changed' && bk !== ak ? `${bk || '(none)'} → ${ak || '(none)'}` : r.after ? ak : bk;
    const name = col.pk > 0 ? `<B>${escapeHtml(col.name)}</B>` : escapeHtml(col.name);
    const mark = r.status ? COLORS[r.status].mark : '';
    out.push(
      '<TR>' +
        `<TD${bg} ALIGN="CENTER" WIDTH="14" PORT="c${i}w">${font(escapeHtml(mark), color)}</TD>` +
        `<TD${bg} ALIGN="LEFT">${font(escapeChange(keys), color)}</TD>` +
        `<TD${bg} ALIGN="LEFT">${font(name, color)}</TD>` +
        `<TD${bg} ALIGN="LEFT" PORT="c${i}e">${font(attributes(r), color)}</TD>` +
        '</TR>',
    );
  });
  return (
    `<TABLE BORDER="1" CELLBORDER="0" CELLSPACING="0" CELLPADDING="4" COLOR="${border}">` +
    out.join('') +
    '</TABLE>'
  );
}

/**
 * Type, NOT NULL and default of a row; for a changed column, each attribute
 * that differs is written as "old → new".
 * @param {Row} r
 */
function attributes(r) {
  const parts = [];
  const small = (text) => `<FONT POINT-SIZE="9">${escapeChange(text)}</FONT>`;
  if (r.status === 'changed' && r.before && r.after) {
    const { before: o, after: n } = r;
    if (o.type !== n.type) parts.push(escapeChange(`${o.type || '(none)'} → ${n.type || '(none)'}`));
    else if (n.type) parts.push(escapeHtml(n.type));
    if (o.notNull !== n.notNull) parts.push(small(o.notNull ? 'NOT NULL → NULL' : 'NULL → NOT NULL'));
    else if (n.notNull) parts.push(small('NOT NULL'));
    if (o.default !== n.default) parts.push(small(`DEFAULT ${defaultText(o.default)} → ${defaultText(n.default)}`));
    else if (n.default != null) parts.push(small(`DEFAULT ${defaultText(n.default)}`));
  } else {
    const c = r.after ?? r.before;
    if (c.type) parts.push(escapeHtml(c.type));
    if (c.notNull) parts.push(small('NOT NULL'));
    if (c.default != null) parts.push(small(`DEFAULT ${defaultText(c.default)}`));
  }
  return parts.join(' ');
}

/** @param {string|null} value */
function defaultText(value) {
  if (value == null) return '(none)';
  return value.length > MAX_DEFAULT_LENGTH ? `${value.slice(0, MAX_DEFAULT_LENGTH - 3)}...` : value;
}

/**
 * Wraps content in a FONT element. Graphviz rejects empty elements, so empty
 * content is returned as is.
 * @param {string} html
 * @param {string|undefined} color
 */
function font(html, color) {
  if (!html || !color) return html;
  return `<FONT COLOR="${color}">${html}</FONT>`;
}
