const PREFIX = 'er-diff-action';
const ID = /^[A-Za-z0-9._-]{1,64}$/;
const KEY = /^[0-9a-f]{64}$/;
const DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
export const STATES = ['ok', 'nochange', 'oversize', 'error', 'conflict'];

/**
 * Version of what the comment shows. Bump it when the diagram or the comment
 * changes, so existing comments are redrawn even if the migrations did not change.
 */
export const FORMAT = 7;

/**
 * @typedef {object} Marker
 * @property {string} id
 * @property {number} format
 * @property {string|null} key      Fingerprint of the inputs the comment was made from.
 * @property {string} state         One of STATES.
 * @property {string|null} expires  When the linked image expires (ISO 8601, UTC).
 */

/**
 * The hidden marker that identifies this action's comment on a pull request
 * and records what it was made from.
 *
 * @param {{id: string, key: string|null, state: string, expires?: string|null}} m
 */
export function formatMarker({ id, key, state, expires = null }) {
  if (!ID.test(id)) throw new Error(`Invalid marker id: ${id}`);
  if (key != null && !KEY.test(key)) throw new Error('Invalid key in marker');
  if (!STATES.includes(state)) throw new Error(`Invalid state in marker: ${state}`);
  if (expires != null && !DATE.test(expires)) throw new Error('Invalid expiry in marker');
  const parts = [`id=${id}`, `format=${FORMAT}`];
  if (key) parts.push(`key=${key}`);
  parts.push(`state=${state}`);
  if (expires) parts.push(`expires=${expires}`);
  return `<!-- ${PREFIX} ${parts.join(' ')} -->`;
}

/**
 * Reads the marker with the given id from a comment body. Markers written by
 * earlier versions are found too (format 1 or 2), so their comment is updated
 * in place.
 *
 * @param {string|null|undefined} body
 * @param {string} id
 * @returns {Marker|null}
 */
export function parseMarker(body, id) {
  if (!body) return null;
  for (const m of body.matchAll(/<!-- er-diff-action ((?:[a-z-]+=[^\s=]+ ?){1,8})-->/g)) {
    const fields = Object.fromEntries(
      m[1]
        .trim()
        .split(' ')
        .map((kv) => kv.split('=')),
    );
    if (fields.id !== id) continue;
    const format = fields.format === undefined ? 1 : Number(fields.format);
    if (!Number.isInteger(format)) continue;
    if (fields.key !== undefined && !KEY.test(fields.key)) continue;
    if (fields.expires !== undefined && !DATE.test(fields.expires)) continue;
    return {
      id,
      format,
      key: fields.key ?? null,
      state: STATES.includes(fields.state) ? fields.state : 'ok',
      expires: fields.expires ?? null,
    };
  }
  return null;
}

/**
 * Whether the existing comment already shows the result for these inputs, so
 * the run can stop without drawing: same key and format, a final state, and
 * an image that has not expired.
 *
 * @param {Marker|null} previous
 * @param {string} key
 * @param {Date} [now]
 */
export function isUpToDate(previous, key, now = new Date()) {
  if (previous == null || previous.format !== FORMAT || previous.key !== key) return false;
  if (previous.state === 'error' || previous.state === 'conflict') return false;
  return previous.expires == null || Date.parse(previous.expires) > now.getTime();
}

/**
 * The time the artifact uploaded now expires, to the second.
 * @param {number} retentionDays
 * @param {Date} [now]
 */
export function expiryFrom(retentionDays, now = new Date()) {
  return new Date(now.getTime() + retentionDays * 86400_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
}
