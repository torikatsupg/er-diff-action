const PREFIX = 'er-diff-action';
const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64}|none)$/;
const ID = /^[A-Za-z0-9._-]{1,64}$/;
const DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

/**
 * @typedef {object} MarkerData
 * @property {string|null} baseTree  Tree SHA of the migrations directory at the base, or null if absent.
 * @property {string|null} headTree  Tree SHA at the merge commit, or null if absent.
 * @property {string|null} [expires] When the linked images expire (ISO 8601, UTC), if any.
 */

/**
 * The hidden marker that identifies this action's comment on a pull request
 * and records which migration trees it was made from.
 *
 * @param {{id: string} & MarkerData} m
 */
export function formatMarker({ id, baseTree, headTree, expires = null }) {
  if (!ID.test(id)) throw new Error(`Invalid marker id: ${id}`);
  const b = baseTree ?? 'none';
  const h = headTree ?? 'none';
  if (!SHA.test(b) || !SHA.test(h)) throw new Error('Invalid tree SHA in marker');
  if (expires != null && !DATE.test(expires)) throw new Error('Invalid expiry in marker');
  return `<!-- ${PREFIX} id=${id} base-tree=${b} head-tree=${h}${expires ? ` expires=${expires}` : ''} -->`;
}

/**
 * Reads the marker with the given id from a comment body.
 *
 * @param {string|null|undefined} body
 * @param {string} id
 * @returns {MarkerData|null}
 */
export function parseMarker(body, id) {
  if (!body) return null;
  const re =
    /<!-- er-diff-action id=([A-Za-z0-9._-]{1,64}) base-tree=([0-9a-f]+|none) head-tree=([0-9a-f]+|none)(?: expires=(\S+))? -->/g;
  for (const m of body.matchAll(re)) {
    if (m[1] !== id) continue;
    if (!SHA.test(m[2]) || !SHA.test(m[3])) continue;
    if (m[4] !== undefined && !DATE.test(m[4])) continue;
    return {
      baseTree: m[2] === 'none' ? null : m[2],
      headTree: m[3] === 'none' ? null : m[3],
      expires: m[4] ?? null,
    };
  }
  return null;
}

/**
 * Whether the previous comment already covers the current trees and its images
 * (if any) have not expired, so the run can stop without drawing.
 *
 * @param {MarkerData|null} previous
 * @param {MarkerData} current
 * @param {Date} [now]
 */
export function isUpToDate(previous, current, now = new Date()) {
  if (previous == null) return false;
  if (previous.baseTree !== current.baseTree || previous.headTree !== current.headTree) return false;
  return previous.expires == null || Date.parse(previous.expires) > now.getTime();
}

/**
 * The time the artifacts uploaded now expire, to the second.
 * @param {number} retentionDays
 * @param {Date} [now]
 */
export function expiryFrom(retentionDays, now = new Date()) {
  return new Date(now.getTime() + retentionDays * 86400_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
}
