import { describe, expect, it } from 'vitest'
import { buildExpiry, formatMarker, isUpToDate, parseMarker } from './marker.ts'
import type { Marker } from './type.ts'

const KEY = 'a'.repeat(64)
const OTHER_KEY = 'b'.repeat(64)

describe('formatMarker and parseMarker', () => {
  it('round-trips key, changes and expiry', () => {
    const marker = formatMarker({
      id: 'default',
      key: KEY,
      hasChanges: true,
      expires: '2026-01-08T00:00:00Z',
    })

    expect(marker).toBe(
      `<!-- er-diff-action id=default key=${KEY} changed=true expires=2026-01-08T00:00:00Z -->`,
    )
    expect(parseMarker(`${marker}\n### body`, 'default')).toEqual({
      key: KEY,
      hasChanges: true,
      expires: '2026-01-08T00:00:00Z',
    })
    expect(
      parseMarker(
        formatMarker({
          id: 'x',
          key: null,
          hasChanges: false,
        }),
        'x',
      ),
    ).toEqual({
      key: null,
      hasChanges: false,
      expires: null,
    })
  })

  it('only matches the requested id, so two workflows can share a pull request', () => {
    const body = [
      formatMarker({
        id: 'pg',
        key: KEY,
        hasChanges: true,
      }),
      formatMarker({
        id: 'default',
        key: OTHER_KEY,
        hasChanges: false,
      }),
    ].join('\n')

    expect(parseMarker(body, 'default')?.key).toBe(OTHER_KEY)
    expect(parseMarker(body, 'pg')?.key).toBe(KEY)
    expect(parseMarker(body, 'other')).toBeNull()
  })

  it('finds markers of earlier versions, so their comment is updated in place', () => {
    const v1 = `<!-- er-diff-action id=default base-tree=${'c'.repeat(40)} head-tree=none -->`
    const v11 = `<!-- er-diff-action id=default format=11 key=${KEY} state=ok expires=2026-12-08T10:41:05Z -->`

    expect(parseMarker(v1, 'default')).not.toBeNull()
    expect(parseMarker(v11, 'default')).not.toBeNull()
  })

  it('reads every field of older markers, whatever order, extra fields or missing keys', () => {
    const old = `<!-- er-diff-action id=default format=11 state=ok extra-field=1 expires=2026-12-08T10:41:05Z changed=true -->`
    const noKey = '<!-- er-diff-action id=default changed=true-->'

    expect(parseMarker(old, 'default')).toEqual({
      key: null,
      hasChanges: true,
      expires: '2026-12-08T10:41:05Z',
    })
    expect(parseMarker(noKey, 'default')).toEqual({ key: null, hasChanges: true, expires: null })
  })

  it('finishes quickly on a 64 KB body built to make the pattern backtrack', () => {
    const run = `a=${Array.from({ length: 9 }, () => 'b'.repeat(40)).join('=')}`
    const bodies = [
      `<!-- er-diff-action ${run}`.padEnd(65536, 'b'),
      `<!-- er-diff-action id=default `.repeat(2000),
      `<!-- er-diff-action ${'a=b '.repeat(16000)}`,
    ]
    const started = performance.now()
    bodies.forEach((body) => {
      expect(parseMarker(body, 'default')).toBeNull()
    })

    expect(performance.now() - started).toBeLessThan(100)
  })

  it('ignores malformed markers', () => {
    expect(
      parseMarker('<!-- er-diff-action id=default key=xyz changed=true -->', 'default'),
    ).toBeNull()
    expect(parseMarker('', 'default')).toBeNull()
    expect(parseMarker(null, 'default')).toBeNull()
  })

  it('refuses values that would break out of the comment', () => {
    expect(() =>
      formatMarker({
        id: 'x -->',
        key: KEY,
        hasChanges: true,
      }),
    ).toThrow()
    expect(() =>
      formatMarker({
        id: 'x',
        key: 'HEAD',
        hasChanges: true,
      }),
    ).toThrow()
    expect(() =>
      formatMarker({
        id: 'x',
        key: KEY,
        hasChanges: true,
        expires: 'soon -->',
      }),
    ).toThrow()
  })
})

describe('isUpToDate', () => {
  const now = new Date('2026-01-05T00:00:00Z')
  const previous = {
    key: KEY,
    hasChanges: true,
    expires: '2026-01-08T00:00:00Z',
  } satisfies Marker

  it('is true for the same key with an unexpired image', () => {
    expect(isUpToDate(previous, KEY, now)).toBe(true)
  })

  it('is true for the same key without an image', () => {
    expect(isUpToDate({ ...previous, expires: null }, KEY, now)).toBe(true)
  })

  it('is false when the inputs changed or the image expired', () => {
    expect(isUpToDate(previous, OTHER_KEY, now)).toBe(false)
    expect(isUpToDate({ ...previous, expires: '2026-01-04T00:00:00Z' }, KEY, now)).toBe(false)
  })

  it('image-ref/AC-17 is false for a comment written without a key, so the next run draws again', () => {
    expect(isUpToDate({ ...previous, key: null, expires: null }, KEY, now)).toBe(false)
  })
})

describe('buildExpiry', () => {
  it('image-ref/AC-6 adds the retention days and drops the milliseconds', () => {
    expect(buildExpiry(7, new Date('2026-01-01T00:00:00.123Z'))).toBe('2026-01-08T00:00:00Z')
  })
})
