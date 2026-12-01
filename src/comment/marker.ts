import {
  MARKER_COMMENT,
  MARKER_DATE,
  MARKER_ID,
  MARKER_KEY,
  MARKER_PREFIX,
  MILLISECONDS,
  MILLISECONDS_PER_DAY,
} from './const.ts'
import type { Marker, MarkerInput } from './type.ts'

/**
 * The hidden marker that identifies this action's comment on a pull request
 * and records what it was made from.
 */
export const formatMarker = ({ id, key, hasChanges, expires = null }: MarkerInput) => {
  if (!MARKER_ID.test(id)) {
    throw new Error(`Invalid marker id: ${id}`)
  }
  if (key != null && !MARKER_KEY.test(key)) {
    throw new Error('Invalid key in marker')
  }
  if (expires != null && !MARKER_DATE.test(expires)) {
    throw new Error('Invalid expiry in marker')
  }
  const fields = [
    `id=${id}`,
    ...(key ? [`key=${key}`] : []),
    `changed=${hasChanges}`,
    ...(expires ? [`expires=${expires}`] : []),
  ]

  return `<!-- ${MARKER_PREFIX} ${fields.join(' ')} -->`
}

/**
 * Reads the marker with the given id from a comment body. Markers written by
 * earlier versions are found too, so their comment is updated in place.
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
    if (fields.key !== undefined && !MARKER_KEY.test(fields.key)) {
      continue
    }
    if (fields.expires !== undefined && !MARKER_DATE.test(fields.expires)) {
      continue
    }

    return {
      key: fields.key ?? null,
      hasChanges: fields.changed === String(true),
      expires: fields.expires ?? null,
    }
  }

  return null
}

/**
 * Whether the existing comment already shows the result for this key, so the
 * run can stop without drawing: the image, if any, must not have expired.
 */
export const isUpToDate = (previous: Marker, key: string, now = new Date()) =>
  previous.key === key && (previous.expires == null || Date.parse(previous.expires) > now.getTime())

/** The time an image stored now expires, to the second. */
export const buildExpiry = (retentionDays: number, now = new Date()) =>
  new Date(now.getTime() + retentionDays * MILLISECONDS_PER_DAY)
    .toISOString()
    .replace(MILLISECONDS, 'Z')
