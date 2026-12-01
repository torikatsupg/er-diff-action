import { createHash } from 'node:crypto';
import { git, assertObjectId } from './git.js';

/**
 * Turns a glob pattern into a regular expression matched against paths
 * relative to the repository root. Supports `*`, `**`, `?`, `[...]` and `{a,b}`.
 *
 * @param {string} pattern
 */
export function globToRegExp(pattern) {
  const p = pattern.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\//, '');
  let re = '';
  let i = 0;
  let braces = 0;
  while (i < p.length) {
    const ch = p[i];
    if (ch === '*') {
      if (p[i + 1] === '*') {
        const slash = p[i + 2] === '/';
        re += slash ? '(?:.*/)?' : '.*';
        i += slash ? 3 : 2;
      } else {
        re += '[^/]*';
        i += 1;
      }
    } else if (ch === '?') {
      re += '[^/]';
      i += 1;
    } else if (ch === '[') {
      const end = p.indexOf(']', i + 1);
      if (end < 0) {
        re += '\\[';
        i += 1;
      } else {
        const body = p.slice(i + 1, end).replace(/^!/, '^').replace(/\\/g, '\\\\');
        re += `[${body}]`;
        i = end + 1;
      }
    } else if (ch === '{') {
      re += '(?:';
      braces += 1;
      i += 1;
    } else if (ch === '}' && braces > 0) {
      re += ')';
      braces -= 1;
      i += 1;
    } else if (ch === ',' && braces > 0) {
      re += '|';
      i += 1;
    } else {
      re += ch.replace(/[.+^$()|\\/]/g, '\\$&');
      i += 1;
    }
  }
  if (braces > 0) throw new Error(`Unbalanced "{" in pattern: ${pattern}`);
  return new RegExp(`^${re}$`);
}

/**
 * Compares file names so that numbers inside them compare as numbers
 * ("2_a.sql" before "10_b.sql"); other characters compare by code unit.
 *
 * @param {string} a
 * @param {string} b
 */
export function compareNumeric(a, b) {
  const re = /(\d+)|(\D+)/g;
  const pa = a.match(re) ?? [];
  const pb = b.match(re) ?? [];
  for (let i = 0; i < Math.min(pa.length, pb.length); i++) {
    const x = pa[i];
    const y = pb[i];
    if (x === y) continue;
    const dx = /^\d/.test(x);
    const dy = /^\d/.test(y);
    if (dx && dy) {
      const nx = BigInt(x);
      const ny = BigInt(y);
      if (nx !== ny) return nx < ny ? -1 : 1;
      if (x.length !== y.length) return x.length < y.length ? 1 : -1; // "01" after "1"
      continue;
    }
    return x < y ? -1 : 1;
  }
  return pa.length - pb.length;
}

/**
 * Orders migration files: by file name (numbers compared as numbers, or plain
 * code unit order), then by full path.
 *
 * @template {{path: string}} T
 * @param {T[]} files
 * @param {'numeric'|'lexical'} order
 * @returns {T[]}
 */
export function orderFiles(files, order) {
  const base = (p) => p.slice(p.lastIndexOf('/') + 1);
  const lexical = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const cmp = order === 'numeric' ? compareNumeric : lexical;
  return [...files].sort((a, b) => cmp(base(a.path), base(b.path)) || lexical(a.path, b.path));
}

/**
 * Picks the migration files of a commit.
 *
 * @param {{path: string, sha: string}[]} all  Every file of the commit.
 * @param {{include: string[], exclude: string[], order: 'numeric'|'lexical'}} options
 */
export function selectFiles(all, { include, exclude, order }) {
  const inc = include.map(globToRegExp);
  const exc = exclude.map(globToRegExp);
  const base = (p) => p.slice(p.lastIndexOf('/') + 1);
  // An exclude pattern without "/" also matches the file name alone, so "*.down.sql" works anywhere.
  const excluded = (p) => exc.some((re, i) => re.test(p) || (!exclude[i].includes('/') && re.test(base(p))));
  return orderFiles(
    all.filter((f) => inc.some((re) => re.test(f.path)) && !excluded(f.path)),
    order,
  );
}

/**
 * Lists every regular file of a commit with its blob SHA.
 * @param {string} cwd
 * @param {string} commit
 * @returns {Promise<{path: string, sha: string}[]>}
 */
export async function listFiles(cwd, commit) {
  const out = await git(cwd, ['ls-tree', '-r', '-z', '--full-tree', assertObjectId(commit)]);
  return out
    .split('\0')
    .filter(Boolean)
    .map((line) => {
      const tab = line.indexOf('\t');
      const [mode, type, sha] = line.slice(0, tab).split(' ');
      return { mode, type, sha, path: line.slice(tab + 1) };
    })
    .filter((e) => e.type === 'blob' && e.mode !== '120000')
    .map(({ path, sha }) => ({ path, sha }));
}

/**
 * @param {string} cwd
 * @param {{path: string, sha: string}[]} files
 * @returns {Promise<{name: string, sql: string}[]>}
 */
export async function readFiles(cwd, files) {
  const out = [];
  for (const f of files) out.push({ name: f.path, sql: await git(cwd, ['cat-file', 'blob', assertObjectId(f.sha)]) });
  return out;
}

/**
 * A fingerprint of the files applied on each side and the options that
 * affect the output. The same key means the same comment.
 *
 * @param {object} parts
 */
export function fingerprint(parts) {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

/**
 * @param {{path: string, sha: string}[]} a
 * @param {{path: string, sha: string}[]} b
 */
export function sameFiles(a, b) {
  return a.length === b.length && a.every((f, i) => f.path === b[i].path && f.sha === b[i].sha);
}
