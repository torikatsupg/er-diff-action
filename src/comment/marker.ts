import {
  FORMAT,
  LEGACY_FORMAT,
  MARKER_COMMENT,
  MARKER_DATE,
  MARKER_ID,
  MARKER_KEY,
  MARKER_PREFIX,
  MILLISECONDS,
  MILLISECONDS_PER_DAY,
  STATE,
} from './const.ts'
import type { Marker, MarkerInput, State } from './type.ts'

/**
 * The hidden marker that identifies this action's comment on a pull request
 * and records what it was made from.
 */
export const formatMarker = ({ id, key, state, expires = null }: MarkerInput) => {
  if (!MARKER_ID.test(id)) {
    throw new Error(`Invalid marker id: ${id}`)
  }
  if (key != null && !MARKER_KEY.test(key)) {
    throw new Error('Invalid key in marker')
  }
  if (!isState(state)) {
    throw new Error(`Invalid state in marker: ${state}`)
  }
  if (expires != null && !MARKER_DATE.test(expires)) {
    throw new Error('Invalid expiry in marker')
  }
  const fields = [
    `id=${id}`,
    `format=${FORMAT}`,
    ...(key ? [`key=${key}`] : []),
    `state=${state}`,
    ...(expires ? [`expires=${expires}`] : []),
  ]

  return `<!-- ${MARKER_PREFIX} ${fields.join(' ')} -->`
}

/**
 * Reads the marker with the given id from a comment body. Markers written by
 * earlier versions are found too (format 1 or 2), so their comment is updated
 * in place.
 */
export const parseMarker = (body: string | null | undefined, id: string): Marker | null => {
  if (!body) {
    return null
  }
  for (const match of body.matchAll(MARKER_COMMENT)) {
    const fields = Object.fromEntries(
      (match[1] ?? '')
        .trim()
        .split(' ')
        .map((pair) => {
          const [name, value] = pair.split('=')

          return [name, value] as const
        }),
    )
    if (fields.id !== id) {
      continue
    }
    const format = fields.format === undefined ? LEGACY_FORMAT : Number(fields.format)
    if (!Number.isInteger(format)) {
      continue
    }
    if (fields.key !== undefined && !MARKER_KEY.test(fields.key)) {
      continue
    }
    if (fields.expires !== undefined && !MARKER_DATE.test(fields.expires)) {
      continue
    }

    return {
      id,
      format,
      key: fields.key ?? null,
      state: isState(fields.state) ? fields.state : STATE.OK,
      expires: fields.expires ?? null,
    }
  }

  return null
}

/**
 * Whether the existing comment already shows the result for these inputs, so
 * the run can stop without drawing: same key and format, a final state, and
 * an image that has not expired.
 */
export const isUpToDate = (previous: Marker | null, key: string, now = new Date()) => {
  if (previous == null || previous.format !== FORMAT || previous.key !== key) {
    return false
  }
  if (
    previous.state === STATE.ERROR ||
    previous.state === STATE.CONFLICT ||
    previous.state === STATE.NO_IMAGE
  ) {
    return false
  }

  return previous.expires == null || Date.parse(previous.expires) > now.getTime()
}

/** The time an image stored now expires, to the second. */
export const buildExpiry = (retentionDays: number, now = new Date()) =>
  new Date(now.getTime() + retentionDays * MILLISECONDS_PER_DAY)
    .toISOString()
    .replace(MILLISECONDS, 'Z')

const isState = (value: unknown): value is State =>
  Object.values(STATE).some((state) => state === value)
