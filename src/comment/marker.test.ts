import { describe, expect, it } from 'vitest'
import { FORMAT, STATE } from './const.ts'
import { buildExpiry, formatMarker, isUpToDate, parseMarker } from './marker.ts'
import type { Marker } from './type.ts'

const KEY = 'a'.repeat(64)
const OTHER_KEY = 'b'.repeat(64)

describe('formatMarker and parseMarker', () => {
  it('round-trips id, key, state and expiry', () => {
    const marker = formatMarker({
      id: 'default',
      key: KEY,
      state: STATE.OK,
      expires: '2026-01-08T00:00:00Z',
    })

    expect(marker).toBe(
      `<!-- er-diff-action id=default format=${FORMAT} key=${KEY} state=ok expires=2026-01-08T00:00:00Z -->`,
    )
    expect(parseMarker(`${marker}\n### body`, 'default')).toEqual({
      id: 'default',
      format: FORMAT,
      key: KEY,
      state: STATE.OK,
      expires: '2026-01-08T00:00:00Z',
    })
    expect(
      parseMarker(
        formatMarker({
          id: 'x',
          key: null,
          state: STATE.CONFLICT,
        }),
        'x',
      ),
    ).toEqual({
      id: 'x',
      format: FORMAT,
      key: null,
      state: STATE.CONFLICT,
      expires: null,
    })
  })

  it('only matches the requested id, so two workflows can share a pull request', () => {
    const body = [
      formatMarker({
        id: 'pg',
        key: KEY,
        state: STATE.OK,
      }),
      formatMarker({
        id: 'default',
        key: OTHER_KEY,
        state: STATE.NO_CHANGE,
      }),
    ].join('\n')

    expect(parseMarker(body, 'default')?.key).toBe(OTHER_KEY)
    expect(parseMarker(body, 'pg')?.key).toBe(KEY)
    expect(parseMarker(body, 'other')).toBeNull()
  })

  it('finds markers of earlier versions, so their comment is updated in place', () => {
    const v1 = `<!-- er-diff-action id=default base-tree=${'c'.repeat(40)} head-tree=none -->`
    const v2 = `<!-- er-diff-action id=default format=2 base-tree=${'c'.repeat(40)} head-tree=none expires=2026-12-08T10:41:05Z -->`

    expect(parseMarker(v1, 'default')?.format).toBe(1)
    expect(parseMarker(v2, 'default')?.format).toBe(2)
    // An older format is never up to date, so the run draws again.
    expect(isUpToDate(parseMarker(v2, 'default'), KEY)).toBe(false)
  })

  it('ignores malformed markers', () => {
    expect(
      parseMarker('<!-- er-diff-action id=default format=3 key=xyz state=ok -->', 'default'),
    ).toBeNull()
    expect(parseMarker('', 'default')).toBeNull()
    expect(parseMarker(null, 'default')).toBeNull()
  })

  it('treats an unknown state as ok', () => {
    expect(
      parseMarker(`<!-- er-diff-action id=default format=${FORMAT} state=weird -->`, 'default')
        ?.state,
    ).toBe(STATE.OK)
  })

  it('refuses values that would break out of the comment', () => {
    expect(() =>
      formatMarker({
        id: 'x -->',
        key: KEY,
        state: STATE.OK,
      }),
    ).toThrow()
    expect(() =>
      formatMarker({
        id: 'x',
        key: 'HEAD',
        state: STATE.OK,
      }),
    ).toThrow()
    expect(() =>
      formatMarker({
        id: 'x',
        key: KEY,
        state: 'bad' as typeof STATE.OK,
      }),
    ).toThrow()
    expect(() =>
      formatMarker({
        id: 'x',
        key: KEY,
        state: STATE.OK,
        expires: 'soon -->',
      }),
    ).toThrow()
  })
})

describe('isUpToDate', () => {
  const now = new Date('2026-01-05T00:00:00Z')
  const previous = {
    id: 'default',
    format: FORMAT,
    key: KEY,
    state: STATE.OK,
    expires: '2026-01-08T00:00:00Z',
  } satisfies Marker

  it('is true for the same key and format with an unexpired image', () => {
    expect(isUpToDate(previous, KEY, now)).toBe(true)
  })

  it('is true for a final state that has no image', () => {
    expect(
      isUpToDate(
        {
          ...previous,
          state: STATE.NO_CHANGE,
          expires: null,
        },
        KEY,
        now,
      ),
    ).toBe(true)
    expect(
      isUpToDate(
        {
          ...previous,
          state: STATE.OVERSIZE,
          expires: null,
        },
        KEY,
        now,
      ),
    ).toBe(true)
  })

  it('is false when the inputs, the format or the image changed', () => {
    expect(isUpToDate(previous, OTHER_KEY, now)).toBe(false)
    expect(isUpToDate({ ...previous, expires: '2026-01-04T00:00:00Z' }, KEY, now)).toBe(false)
    expect(isUpToDate({ ...previous, format: FORMAT - 1 }, KEY, now)).toBe(false)
    expect(isUpToDate(null, KEY, now)).toBe(false)
  })

  it('is false after an error or a conflict, so the next run retries', () => {
    expect(isUpToDate({ ...previous, state: STATE.ERROR }, KEY, now)).toBe(false)
    expect(isUpToDate({ ...previous, state: STATE.CONFLICT }, KEY, now)).toBe(false)
  })

  it('image-ref/AC-17 is false after an image that could not be stored, so the next run retries', () => {
    expect(
      isUpToDate(
        {
          ...previous,
          state: STATE.NO_IMAGE,
          expires: null,
        },
        KEY,
        now,
      ),
    ).toBe(false)
  })
})

describe('buildExpiry', () => {
  it('image-ref/AC-6 adds the retention days and drops the milliseconds', () => {
    expect(buildExpiry(7, new Date('2026-01-01T00:00:00.123Z'))).toBe('2026-01-08T00:00:00Z')
  })
})
