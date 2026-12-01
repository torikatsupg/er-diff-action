import type * as github from '@actions/github'
import type { ImageFailureReason } from '../comment/type.ts'
import type { Direction, EdgeStyle, Scope } from '../diagram/type.ts'
import type { Order } from '../git/type.ts'
import type { Dialect } from '../schema/type.ts'

export type Octokit = ReturnType<typeof github.getOctokit>

export type Inputs = {
  dialect: Dialect
  include: string[]
  exclude: string[]
  order: Order
  scope: Scope
  maxTables: number
  maxPixels: number
  retentionDays: number
  edgeStyle: EdgeStyle
  direction: Direction
  collapse: boolean
  id: string
  token: string
}

export type CommentTarget = {
  owner: string
  repo: string
  issueNumber: number
}

export type ImageTarget = {
  owner: string
  repo: string
  /** e.g. https://github.com */
  serverUrl: string
}

export type ImageToPublish = {
  png: Uint8Array
  pullNumber: number
  id: string
  runId: number
  runAttempt: number
  /** When the image may be removed (ISO 8601, UTC, to the second). */
  expires: string
}

/** What an image ref's name says; see IMAGE_REF_NAME. */
export type ImageRefName = {
  expiresAt: number
  pullNumber: number
  id: string
  runId: number
  runAttempt: number
}

export type PublishResult =
  | { url: string; failure: null }
  | { url: null; failure: ImageFailureReason }
