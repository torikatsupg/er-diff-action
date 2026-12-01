import type { Risk, SchemaDiff } from '../diff/type.ts'
import type { Dialect } from '../schema/type.ts'
import type { ValueOf } from '../utils/types.ts'
import type { IMAGE_FAILURE, SIDE } from './const.ts'

export type Side = ValueOf<typeof SIDE>

export type ImageFailureReason = ValueOf<typeof IMAGE_FAILURE>

export type DiagramImage = {
  url: string
  /** The PNG's own size in pixels. */
  width: number
  height: number
}

export type Marker = {
  /** The fingerprint of what the comment shows; null when the next run must draw it again. */
  key: string | null
  hasChanges: boolean
  /** When the linked image expires (ISO 8601, UTC). */
  expires: string | null
}

export type MarkerInput = {
  id: string
  key: string | null
  hasChanges: boolean
  expires?: string | null
}

export type ChangesBodyInput = {
  marker: string
  dialect: Dialect
  patterns: readonly string[]
  diff: SchemaDiff
  risks: readonly Risk[]
  /** Null when the diagram was left out or could not be stored. */
  image: DiagramImage | null
  imageFailure: ImageFailureReason | null
  omittedReason: string | null
  baseSha: string
  headSha: string
  runUrl: string
  maxLength?: number
}

export type ErrorBodyInput = {
  marker: string
  side: Side
  sha: string
  file: string
  error: string
}

/** The lines of a list that fit the budget, and the characters they use. */
export type FittedList = {
  lines: string[]
  used: number
}
