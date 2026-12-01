import type { Risk, SchemaDiff } from '../diff/type.ts'
import type { Dialect } from '../schema/type.ts'
import type { ValueOf } from '../utils/types.ts'
import type { SIDE, STATE } from './const.ts'

export type State = ValueOf<typeof STATE>

export type Side = ValueOf<typeof SIDE>

export type Marker = {
  id: string
  format: number
  /** Fingerprint of the inputs the comment was made from. */
  key: string | null
  state: State
  /** When the linked image expires (ISO 8601, UTC). */
  expires: string | null
}

export type MarkerInput = {
  id: string
  key: string | null
  state: State
  expires?: string | null
}

export type ChangesBodyInput = {
  marker: string
  dialect: Dialect
  patterns: readonly string[]
  diff: SchemaDiff
  risks: readonly Risk[]
  /** Null when the diagram was left out. */
  imageUrl: string | null
  /** Why the diagram was left out. */
  omittedReason: string | null
  /** When the image expires (ISO 8601). */
  expires: string | null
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
