import type { Risk, SchemaDiff, Side } from '../diff/type.ts'
import type { Dialect } from '../schema/type.ts'
import type { ValueOf } from '../utils/types.ts'
import type { IMAGE_FAILURE, STORED_DIAGRAM } from './const.ts'

export type ImageFailureReason = ValueOf<typeof IMAGE_FAILURE>

export type DiagramImage = {
  url: string
  /** The PNG's own size in pixels. */
  width: number
  height: number
}

/** The stored image, why storing it failed, or why the diagram was left out. */
export type StoredDiagram =
  | {
      kind: typeof STORED_DIAGRAM.STORED
      image: DiagramImage
      /** When the stored image expires (ISO 8601, UTC). */
      expires: string
    }
  | {
      kind: typeof STORED_DIAGRAM.FAILED
      failure: ImageFailureReason
    }
  | {
      kind: typeof STORED_DIAGRAM.OMITTED
      reason: string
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
  diagram: StoredDiagram
  baseSha: string
  headSha: string
  runUrl: string
  maxLength?: number
}

/** The escaped objects of one kind of risk, under the line's label. */
export type RiskGroup = {
  label: string
  objects: string[]
}

export type ErrorBodyInput = {
  marker: string
  side: Side
  sha: string
  file: string
  error: string
}
