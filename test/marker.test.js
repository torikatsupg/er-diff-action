import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expiryFrom, formatMarker, isUpToDate, parseMarker } from '../src/marker.js';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);

test('round-trips tree SHAs, including a missing directory', () => {
  const m = formatMarker({ id: 'default', baseTree: null, headTree: B });
  assert.equal(m, `<!-- er-diff-action id=default base-tree=none head-tree=${B} -->`);
  assert.deepEqual(parseMarker(`${m}\n### body`, 'default'), { baseTree: null, headTree: B, expires: null });
});

test('only matches the requested id', () => {
  const body = `${formatMarker({ id: 'api', baseTree: A, headTree: B })}\n${formatMarker({ id: 'default', baseTree: B, headTree: A })}`;
  assert.deepEqual(parseMarker(body, 'default'), { baseTree: B, headTree: A, expires: null });
  assert.deepEqual(parseMarker(body, 'api'), { baseTree: A, headTree: B, expires: null });
  assert.equal(parseMarker(body, 'other'), null);
});

test('ignores malformed markers and empty bodies', () => {
  assert.equal(parseMarker(`<!-- er-diff-action id=default base-tree=abc head-tree=${B} -->`, 'default'), null);
  assert.equal(parseMarker('', 'default'), null);
  assert.equal(parseMarker(null, 'default'), null);
});

test('rejects values that would break the marker', () => {
  assert.throws(() => formatMarker({ id: 'x -->', baseTree: A, headTree: B }));
  assert.throws(() => formatMarker({ id: 'x', baseTree: 'HEAD', headTree: B }));
});

test('round-trips the expiry', () => {
  const expires = expiryFrom(7, new Date('2026-01-01T00:00:00.123Z'));
  assert.equal(expires, '2026-01-08T00:00:00Z');
  const m = formatMarker({ id: 'default', baseTree: A, headTree: B, expires });
  assert.deepEqual(parseMarker(m, 'default'), { baseTree: A, headTree: B, expires });
  assert.throws(() => formatMarker({ id: 'default', baseTree: A, headTree: B, expires: 'soon -->' }));
});

test('is up to date only for the same trees and unexpired images', () => {
  const now = new Date('2026-01-05T00:00:00Z');
  const cur = { baseTree: A, headTree: B };
  assert.equal(isUpToDate({ ...cur, expires: null }, cur, now), true);
  assert.equal(isUpToDate({ ...cur, expires: '2026-01-08T00:00:00Z' }, cur, now), true);
  assert.equal(isUpToDate({ ...cur, expires: '2026-01-04T00:00:00Z' }, cur, now), false, 'expired images are drawn again');
  assert.equal(isUpToDate({ baseTree: A, headTree: A, expires: null }, cur, now), false);
  assert.equal(isUpToDate(null, cur, now), false);
  assert.equal(isUpToDate({ baseTree: null, headTree: B }, { baseTree: null, headTree: B }, now), true);
});
