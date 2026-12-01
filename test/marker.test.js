import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expiryFrom, FORMAT, formatMarker, isUpToDate, parseMarker } from '../src/marker.js';

const K = 'a'.repeat(64);
const K2 = 'b'.repeat(64);

test('round-trips id, key, state and expiry', () => {
  const m = formatMarker({ id: 'default', key: K, state: 'ok', expires: '2026-01-08T00:00:00Z' });
  assert.equal(m, `<!-- er-diff-action id=default format=${FORMAT} key=${K} state=ok expires=2026-01-08T00:00:00Z -->`);
  assert.deepEqual(parseMarker(`${m}\n### body`, 'default'), { id: 'default', format: FORMAT, key: K, state: 'ok', expires: '2026-01-08T00:00:00Z' });
  assert.deepEqual(parseMarker(formatMarker({ id: 'x', key: null, state: 'conflict' }), 'x'), { id: 'x', format: FORMAT, key: null, state: 'conflict', expires: null });
});

test('only matches the requested id', () => {
  const body = `${formatMarker({ id: 'pg', key: K, state: 'ok' })}\n${formatMarker({ id: 'default', key: K2, state: 'nochange' })}`;
  assert.equal(parseMarker(body, 'default').key, K2);
  assert.equal(parseMarker(body, 'pg').key, K);
  assert.equal(parseMarker(body, 'other'), null);
});

test('finds markers of earlier versions, so their comment is updated', () => {
  const v1 = `<!-- er-diff-action id=default base-tree=${'c'.repeat(40)} head-tree=none -->`;
  const v2 = `<!-- er-diff-action id=default format=2 base-tree=${'c'.repeat(40)} head-tree=none expires=2026-12-08T10:41:05Z -->`;
  assert.equal(parseMarker(v1, 'default').format, 1);
  assert.equal(parseMarker(v2, 'default').format, 2);
  assert.equal(isUpToDate(parseMarker(v2, 'default'), K), false);
});

test('ignores malformed markers', () => {
  assert.equal(parseMarker(`<!-- er-diff-action id=default format=3 key=xyz state=ok -->`, 'default'), null);
  assert.equal(parseMarker('', 'default'), null);
  assert.equal(parseMarker(null, 'default'), null);
});

test('rejects values that would break the marker', () => {
  assert.throws(() => formatMarker({ id: 'x -->', key: K, state: 'ok' }));
  assert.throws(() => formatMarker({ id: 'x', key: 'HEAD', state: 'ok' }));
  assert.throws(() => formatMarker({ id: 'x', key: K, state: 'bad' }));
  assert.throws(() => formatMarker({ id: 'x', key: K, state: 'ok', expires: 'soon -->' }));
});

test('up to date only for the same key and format, a final state, and an unexpired image', () => {
  const now = new Date('2026-01-05T00:00:00Z');
  const prev = { id: 'default', format: FORMAT, key: K, state: 'ok', expires: '2026-01-08T00:00:00Z' };
  assert.equal(isUpToDate(prev, K, now), true);
  assert.equal(isUpToDate({ ...prev, state: 'nochange', expires: null }, K, now), true);
  assert.equal(isUpToDate({ ...prev, state: 'oversize', expires: null }, K, now), true);
  assert.equal(isUpToDate(prev, K2, now), false, 'other inputs');
  assert.equal(isUpToDate({ ...prev, expires: '2026-01-04T00:00:00Z' }, K, now), false, 'expired image');
  assert.equal(isUpToDate({ ...prev, format: FORMAT - 1 }, K, now), false, 'older format');
  assert.equal(isUpToDate({ ...prev, state: 'error' }, K, now), false, 'errors are retried');
  assert.equal(isUpToDate({ ...prev, state: 'conflict' }, K, now), false);
  assert.equal(isUpToDate(null, K, now), false);
});

test('expiry', () => {
  assert.equal(expiryFrom(7, new Date('2026-01-01T00:00:00.123Z')), '2026-01-08T00:00:00Z');
});
