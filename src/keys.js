import { eqName } from './model.js';

/**
 * Key markers of every column of a table, as drawn in the box:
 * PK, FK, UQ (unique index or constraint) and IX (other indexes).
 * When a table has more than one key of a kind, or a key spans several
 * columns, the keys are numbered (FK1, FK2, ...) so it is clear which
 * columns belong together.
 *
 * @param {import('./model.js').Table} table
 * @returns {{columns: Map<string, string[]>, foreignKeys: string[], indexes: string[]}}
 *   Markers per lower-cased column name, and the label of each foreign key and
 *   index (in the table's order).
 */
export function keyLabels(table) {
  /** @type {Map<string, string[]>} */
  const columns = new Map(table.columns.map((c) => [c.name.toLowerCase(), []]));
  const add = (col, label) => {
    const list = columns.get(col.toLowerCase());
    if (list && !list.includes(label)) list.push(label);
  };
  for (const c of table.columns) if (c.pk > 0) add(c.name, 'PK');

  const number = (prefix, groups) => {
    const numbered = groups.length > 1 || groups.some((g) => (g ?? []).length > 1);
    return groups.map((_, i) => (numbered ? `${prefix}${i + 1}` : prefix));
  };
  const fkLabels = number('FK', table.foreignKeys.map((fk) => fk.columns));
  table.foreignKeys.forEach((fk, i) => fk.columns.forEach((c) => add(c, fkLabels[i])));

  const uq = table.indexes.filter((i) => isUnique(i));
  const ix = table.indexes.filter((i) => !isUnique(i));
  const uqLabels = number('UQ', uq.map((i) => i.columns));
  const ixLabels = number('IX', ix.map((i) => i.columns ?? ['(expression)']));
  uq.forEach((idx, i) => (idx.columns ?? []).forEach((c) => add(c, uqLabels[i])));
  ix.forEach((idx, i) => (idx.columns ?? []).forEach((c) => add(c, ixLabels[i])));
  const indexes = table.indexes.map((idx) => (isUnique(idx) ? uqLabels[uq.indexOf(idx)] : ixLabels[ix.indexOf(idx)]));
  return { columns, foreignKeys: fkLabels, indexes };
}

/**
 * A unique index or constraint that guarantees uniqueness of plain columns.
 * Partial and expression unique indexes are drawn as IX.
 * @param {import('./model.js').Index} idx
 */
export function isUnique(idx) {
  return idx.unique && !idx.partial && idx.columns != null;
}

/**
 * What a column's keys mean, independent of numbering: used to decide whether
 * a column's keys changed. Indexes (IX) are not keys and are left out.
 *
 * @param {import('./model.js').Table} table
 * @param {import('./model.js').Column} col
 * @returns {string}
 */
export function keySignature(table, col) {
  const parts = [];
  if (col.pk > 0) parts.push('PK');
  const set = (cols) => cols.map((c) => c.toLowerCase()).sort().join(',');
  for (const fk of table.foreignKeys) {
    if (fk.columns.some((c) => eqName(c, col.name))) parts.push(`FK(${set(fk.columns)})`);
  }
  for (const idx of table.indexes) {
    if (isUnique(idx) && idx.columns.some((c) => eqName(c, col.name))) parts.push(`UQ(${set(idx.columns)})`);
  }
  return parts.sort().join(' ');
}
