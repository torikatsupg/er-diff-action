import { relationEnds, SYMBOLS } from './cardinality.js';
import { keyLabels } from './keys.js';
import { eqName, findTable, nameKey, useDialect } from './model.js';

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
const MAX_TEXT = 40;
/** Tables with more columns than this show only changed and key columns when collapsing. */
export const COLLAPSE_ABOVE = 8;
const NONE = '—';

/**
 * Escapes text for a Graphviz HTML-like label. Graphviz has no width for
 * characters outside ASCII and counts each as a space, so a space is added
 * for each of them to keep the cell wide enough.
 * @param {string} text
 */
export function escapeHtml(text) {
  const s = String(text);
  const wide = (s.match(/[^\x00-\x7f]/g) ?? []).length;
  return (
    s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;')
      .replace(/[\u0000-\u001f\u007f]/g, ' ') + ' '.repeat(wide)
  );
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
 * @property {import('./diff.js').ColumnDiff|undefined} diff
 * @property {import('./model.js').Column|null} before
 * @property {import('./model.js').Column|null} after
 */

/**
 * Merges the columns of both versions of a table: the new order, with removed
 * columns kept next to the column they followed before.
 *
 * @param {import('./model.js').Table|undefined} b
 * @param {import('./model.js').Table|undefined} a
 * @param {import('./diff.js').TableDiff|undefined} td
 * @returns {Row[]}
 */
export function mergeColumns(b, a, td) {
  const get = (name) => td?.columns.get(nameKey(name));
  /** @type {Row[]} */
  const rows = (a ?? b).columns.map((c) => ({
    name: c.name,
    diff: get(c.name),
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
      rows.splice(prev + 1, 0, { name: c.name, diff: get(c.name), before: c, after: null });
      prev += 1;
    }
  }
  return rows;
}

/**
 * @typedef {object} Node
 * @property {import('./model.js').Table|undefined} b
 * @property {import('./model.js').Table|undefined} a
 * @property {import('./diff.js').TableDiff|undefined} td
 * @property {Row[]} rows
 * @property {Set<number>} visible  Indexes of the rows drawn.
 * @property {ReturnType<typeof keyLabels>|null} lb  Key labels before.
 * @property {ReturnType<typeof keyLabels>|null} la  Key labels after.
 * @property {string} id
 * @property {number} labels  Counter for the name nodes of this table's changed relationships.
 */

/**
 * Builds the DOT source of one diagram that overlays the schema before and
 * after the change, in crow's foot notation: lines connect tables and show
 * the cardinality; the PK / FK / UQ / IX markers in the boxes show which
 * columns take part.
 *
 * @param {object} args
 * @param {import('./model.js').Schema} args.before
 * @param {import('./model.js').Schema} args.after
 * @param {import('./diff.js').SchemaDiff} args.diff
 * @param {Set<string>} args.selected   Lower-cased names of the tables to draw.
 * @param {string} args.title
 * @param {'ortho'|'curved'} [args.edgeStyle]
 * @param {boolean} [args.collapse]     Hide unchanged non-key columns of large tables.
 * @param {'vertical'|'horizontal'} [args.direction]  Referencing tables above (vertical) or
 *                                      left of (horizontal) the tables they reference.
 * @param {boolean} [args.lineLabels]   Name changed lines on the line itself. Otherwise the
 *                                      changes are only written under the child table's columns.
 * @returns {string}
 */
export function buildDot({ before, after, diff, selected, title, edgeStyle = 'ortho', collapse = true, lineLabels = false, direction = 'vertical' }) {
  useDialect(after.dialect);
  /** @type {Map<string, Node>} */
  const nodes = new Map();
  const names = new Map();
  for (const s of [before, after]) {
    for (const t of s.tables.values()) {
      if (selected.has(nameKey(t.name))) names.set(nameKey(t.name), t.name);
    }
  }
  [...names.keys()].sort().forEach((key, i) => {
    const b = findTable(before.tables, names.get(key));
    const a = findTable(after.tables, names.get(key));
    const td = diff.tables.get(key);
    const lb = b ? keyLabels(b) : null;
    const la = a ? keyLabels(a) : null;
    const rows = mergeColumns(b, a, td);
    nodes.set(key, { b, a, td, rows, lb, la, visible: visibleRows(rows, lb, la, collapse), id: `t${i}`, labels: 0 });
  });

  const ortho = edgeStyle === 'ortho';
  const lines = [];
  lines.push('digraph er {');
  lines.push(
    `  graph [rankdir=${direction === 'vertical' ? 'TB' : 'LR'}, splines=${ortho ? 'ortho' : 'spline'}, outputorder=edgesfirst, forcelabels=true, ` +
      `nodesep=0.5, ranksep=1.1, pad=0.3, bgcolor="white", fontname="${FONT}", fontsize=16, labelloc=t, labeljust=l, ` +
      `label="${escapeDotString(title)}"];`,
  );
  lines.push(`  node [shape=plain, fontname="${FONT}", fontsize=11, fontcolor="${MUTED.text}"];`);
  lines.push(`  edge [dir=both, color="${MUTED.line}", arrowsize=0.9, penwidth=1.2, fontname="${FONT}"];`);

  for (const n of nodes.values()) lines.push(`  ${n.id} [label=<${tableLabel(n)}>];`);
  if (nodes.size === 0) {
    lines.push(`  empty [shape=box, style="rounded,dashed", color="${MUTED.border}", label="(no tables)"];`);
  }

  // Unchanged relationships first; with outputorder=edgesfirst all lines go behind the boxes.
  const unchanged = [];
  const changed = [];
  for (const n of nodes.values()) {
    const removed = n.td?.relations.removed ?? [];
    const added = n.td?.relations.added ?? [];
    const modified = n.td?.relations.changed ?? [];
    const opts = { ortho, lineLabels, vertical: direction === 'vertical' };
    for (const fk of removed) changed.push(edge(nodes, before, n, n.b, fk, 'removed', opts));
    for (const fk of n.a?.foreignKeys ?? []) {
      const change = modified.find((c) => c.after === fk);
      if (change) changed.push(edge(nodes, after, n, n.a, fk, 'changed', opts, change.what));
      else if (added.includes(fk)) changed.push(edge(nodes, after, n, n.a, fk, 'added', opts));
      else unchanged.push(edge(nodes, after, n, n.a, fk, undefined, opts));
    }
  }
  lines.push(...unchanged.filter(Boolean), ...changed.filter(Boolean));
  lines.push('}');
  return lines.join('\n') + '\n';
}

/**
 * @param {Row[]} rows
 * @param {ReturnType<typeof keyLabels>|null} lb
 * @param {ReturnType<typeof keyLabels>|null} la
 * @param {boolean} collapse
 */
function visibleRows(rows, lb, la, collapse) {
  const all = new Set(rows.map((_, i) => i));
  if (!collapse || rows.length <= COLLAPSE_ABOVE) return all;
  const isKey = (labels) => (labels ?? []).some((l) => !l.startsWith('IX'));
  const keep = new Set(
    rows
      .map((r, i) => [r, i])
      .filter(([r]) => r.diff || isKey(lb?.columns.get(nameKey(r.name))) || isKey(la?.columns.get(nameKey(r.name))))
      .map(([, i]) => i),
  );
  return rows.length - keep.size >= 2 ? keep : all;
}

/**
 * @param {Map<string, Node>} nodes
 * @param {import('./model.js').Schema} schema  The version the foreign key belongs to.
 * @param {Node} child
 * @param {import('./model.js').Table} table
 * @param {import('./model.js').ForeignKey} fk
 * @param {'added'|'removed'|'changed'|undefined} status
 * @param {{ortho: boolean, lineLabels: boolean, vertical: boolean}} opts
 * @param {string[]} [what]  For "changed": what changed, as "old → new".
 */
function edge(nodes, schema, child, table, fk, status, { ortho, lineLabels, vertical }, what = []) {
  const parentTable = findTable(schema.tables, fk.refTable);
  const parent = parentTable && nodes.get(nameKey(parentTable.name));
  if (!parent) return null;
  const ends = relationEnds(table, fk);
  let from = child.id;
  let to = parent.id;
  if (!ortho && !vertical) {
    // Horizontal curved lines start at the referencing row and end at the
    // referenced row: the child is usually left of its parent, so leave on the
    // right and enter on the left. Vertically, lines from row sides would loop
    // around the boxes, so they connect the boxes like ortho lines do.
    from += port(child, fk.columns[0], 'e');
    to += port(parent, fk.refColumns[0], 'w');
  }
  if (!status) {
    return `  ${from} -> ${to} [arrowtail=${SYMBOLS[ends.child]}, arrowhead=${SYMBOLS[ends.parent]}];`;
  }
  // A relationship that changed is drawn through a small node that holds its name:
  // dashed red (old) and green (new) when it points at another table, one yellow
  // line saying what changed when it still connects the same two tables.
  // Graphviz places nodes so they never overlap, whereas edge labels (and
  // xlabels) can end up under a box with ortho lines and rankdir=LR. The line
  // passes behind the name's white background.
  const color = COLORS[status].line;
  const style = [`color="${color}"`, 'penwidth=2.2', ...(status === 'removed' ? ['style=dashed'] : [])].join(', ');
  if (!lineLabels) {
    return `  ${from} -> ${to} [arrowtail=${SYMBOLS[ends.child]}, arrowhead=${SYMBOLS[ends.parent]}, ${style}];`;
  }
  const label = `${child.id}_${status[0]}${child.labels++}`;
  return [
    `  ${label} [shape=plain, label=<${edgeLabel(fk, color, status === 'changed' ? what : actions(fk))}>];`,
    `  ${from} -> ${label} [arrowtail=${SYMBOLS[ends.child]}, arrowhead=none, ${style}];`,
    `  ${label} -> ${to} [arrowtail=none, arrowhead=${SYMBOLS[ends.parent]}, ${style}];`,
  ].join('\n');
}

/**
 * @param {import('./model.js').ForeignKey} fk
 * @param {string} color
 * @param {string[]} details  Lines under the name.
 */
function edgeLabel(fk, color, details) {
  const lines = [`${fk.columns.join(', ')} → ${fk.refTable}`, ...details];
  const text = lines.map((l) => escapeHtml(truncate(l))).join('<BR/>');
  return (
    '<TABLE BORDER="0" CELLBORDER="0" CELLSPACING="0" CELLPADDING="2" BGCOLOR="white">' +
    `<TR><TD><FONT POINT-SIZE="9" COLOR="${color}">${text}</FONT></TD></TR></TABLE>`
  );
}

/** @param {import('./model.js').ForeignKey} fk */
function actions(fk) {
  const out = [];
  if (fk.onDelete !== 'NO ACTION') out.push(`ON DELETE ${fk.onDelete}`);
  if (fk.onUpdate !== 'NO ACTION') out.push(`ON UPDATE ${fk.onUpdate}`);
  return out;
}

/**
 * @param {Node} node
 * @param {string} column
 * @param {'w'|'e'} side
 */
function port(node, column, side) {
  const i = node.rows.findIndex((r) => eqName(r.name, column ?? ''));
  return i >= 0 && node.visible.has(i) ? `:"c${i}${side}":${side}` : '';
}

/** @param {Node} n */
function tableLabel(n) {
  const { b, a, td, rows, lb, la, visible } = n;
  const t = a ?? b;
  const tableStatus = td?.status === 'added' || td?.status === 'removed' ? td.status : undefined;
  // A renamed table has a yellow header that shows the old and the new name.
  const headStatus = tableStatus ?? (td?.renamedFrom ? 'changed' : undefined);
  const header = headStatus ? COLORS[headStatus].fill : td ? HEADER : MUTED.header;
  const border = tableStatus ? COLORS[tableStatus].line : td ? BORDER : MUTED.border;
  const mark = headStatus ? `${COLORS[headStatus].mark} ` : '';
  const title = td?.renamedFrom ? `${td.renamedFrom} → ${t.name}` : t.name;
  const out = [];
  out.push(
    `<TR><TD COLSPAN="4" BGCOLOR="${header}" ALIGN="CENTER">` +
      font(`<B>${escapeHtml(mark + title)}</B>`, td ? TEXT : undefined) +
      '</TD></TR>',
  );

  rows.forEach((r, i) => {
    if (!visible.has(i)) return;
    const status = r.diff?.status;
    const color = status ? TEXT : undefined;
    const bg = status ? ` BGCOLOR="${COLORS[status].fill}"` : '';
    const labelsOf = (labels) => (labels?.columns.get(nameKey(r.name)) ?? []).join(' ');
    const bk = r.before ? labelsOf(lb) : '';
    const ak = r.after ? labelsOf(la) : '';
    // The markers can stay the same while the key changed (FK1 grew from one to two
    // columns); then the yellow row alone shows it.
    const keys = r.diff?.changed.keys && bk !== ak ? `${bk || NONE} → ${ak || NONE}` : r.after ? ak : bk;
    const col = r.after ?? r.before;
    const name = col.pk > 0 ? `<B>${escapeHtml(col.name)}</B>` : escapeHtml(col.name);
    out.push(
      '<TR>' +
        `<TD${bg} ALIGN="CENTER" WIDTH="14" PORT="c${i}w">${font(escapeHtml(status ? COLORS[status].mark : ''), color)}</TD>` +
        `<TD${bg} ALIGN="LEFT">${font(escapeHtml(keys), color)}</TD>` +
        `<TD${bg} ALIGN="LEFT">${font(name, color)}</TD>` +
        `<TD${bg} ALIGN="LEFT" PORT="c${i}e">${font(attributes(r), color)}</TD>` +
        '</TR>',
    );
  });
  const hidden = rows.length - visible.size;
  if (hidden > 0) {
    out.push(
      `<TR><TD COLSPAN="4" ALIGN="LEFT"><FONT POINT-SIZE="9"><I>+${hidden} unchanged column${hidden === 1 ? '' : 's'}</I></FONT></TD></TR>`,
    );
  }
  out.push(...footer(n));
  return (
    `<TABLE BORDER="1" CELLBORDER="0" CELLSPACING="0" CELLPADDING="4" BGCOLOR="white" COLOR="${border}">` +
    out.join('') +
    '</TABLE>'
  );
}

/**
 * Rows under the columns: referential actions of foreign keys, indexes that
 * were added or removed, and a possible rename.
 * @param {Node} n
 */
function footer({ b, a, td, lb, la }) {
  const out = [];
  const row = (text, status) => {
    const bg = status ? ` BGCOLOR="${COLORS[status].fill}"` : '';
    const mark = status ? `${COLORS[status].mark} ` : '';
    return `<TR><TD COLSPAN="4"${bg} ALIGN="LEFT">${font(`<FONT POINT-SIZE="9">${escapeHtml(truncate(mark + text))}</FONT>`, status ? TEXT : undefined)}</TD></TR>`;
  };
  // One row per foreign key whose relationship changed, or that has
  // referential actions: what the line means and what changed.
  const removedFks = td?.relations.removed ?? [];
  const addedFks = td?.relations.added ?? [];
  const tableStatus = td?.status;
  for (const fk of removedFks) {
    if (tableStatus === 'removed' && !actions(fk).length) continue;
    out.push(row([`${lb.foreignKeys[b.foreignKeys.indexOf(fk)]} → ${fk.refTable}`, ...actions(fk)].join(' '), 'removed'));
  }
  (a?.foreignKeys ?? []).forEach((fk, i) => {
    const name = `${la.foreignKeys[i]} → ${fk.refTable}`;
    const change = td?.relations.changed.find((c) => c.after === fk);
    if (change) {
      out.push(row(`${name}: ${change.what.join('; ')}`, 'changed'));
    } else if (addedFks.includes(fk)) {
      if (tableStatus !== 'added' || actions(fk).length) out.push(row([name, ...actions(fk)].join(' '), 'added'));
    } else if (actions(fk).length) {
      out.push(row([name, ...actions(fk)].join(' ')));
    }
  });
  for (const idx of td?.indexes.removed ?? []) {
    if (td.status === 'removed') break;
    out.push(row(`${lb.indexes[b.indexes.indexOf(idx)]} ${indexText(idx)}`, 'removed'));
  }
  (a?.indexes ?? []).forEach((idx, i) => {
    const added = td?.indexes.added.includes(idx);
    if (added && td.status !== 'added') out.push(row(`${la.indexes[i]} ${indexText(idx)}`, 'added'));
    // Partial and expression indexes need their text: the "*" or the
    // expression is not visible on the column rows.
    else if (!added && (idx.partial || !idx.columns)) out.push(row(`${la.indexes[i]} ${indexText(idx)}`));
  });
  return out;
}

/** @param {import('./model.js').Index} idx */
function indexText(idx) {
  return `(${idx.keys})${idx.where ? ` WHERE ${idx.where}` : ''}`;
}

/**
 * Type with "?" when NULL is allowed, and the default; for a changed column,
 * each part that differs is written as "old → new".
 * @param {Row} r
 */
function attributes(r) {
  const typeOf = (c) => `${c.type}${c.notNull ? '' : '?'}`;
  const small = (text) => `<FONT POINT-SIZE="9">${escapeHtml(truncate(text))}</FONT>`;
  const parts = [];
  if (r.diff?.status === 'changed' && r.before && r.after) {
    const { before: o, after: n } = r;
    const { changed } = r.diff;
    if (changed.type || changed.notNull) parts.push(escapeHtml(`${typeOf(o) || NONE} → ${typeOf(n) || NONE}`));
    else if (typeOf(n)) parts.push(escapeHtml(typeOf(n)));
    if (changed.default) parts.push(small(`DEFAULT ${o.default ?? NONE} → ${n.default ?? NONE}`));
    else if (n.default != null) parts.push(small(`DEFAULT ${n.default}`));
  } else {
    const c = r.after ?? r.before;
    if (typeOf(c)) parts.push(escapeHtml(typeOf(c)));
    if (c.default != null) parts.push(small(`DEFAULT ${c.default}`));
  }
  return parts.join(' ');
}

/** @param {string} text */
function truncate(text) {
  return text.length > MAX_TEXT * 2 ? `${text.slice(0, MAX_TEXT * 2 - 3)}...` : text;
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
