import type * as github from '@actions/github'
import type { ImageFailureReason } from '../comment/type.ts'
import type { Direction, EdgeStyle, Scope } from '../diagram/type.ts'
import type { Order } from '../git/type.ts'
import type { Dialect } from '../schema/type.ts'
import type { ValueOf } from '../utils/types.ts'
import type { PUBLISH_STEP } from './const.ts'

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
  imageBranch: string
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
  branch: string
  /** e.g. https://github.com */
  serverUrl: string
}

export type ImageToPublish = {
  png: Uint8Array
  pullNumber: number
  id: string
  /** The fingerprint of what the image shows (64 hex digits). */
  key: string
  /** When the image may be removed from the branch (ISO 8601, UTC, to the second). */
  expires: string
}

export type Clock = {
  now: () => number
  sleep: (milliseconds: number) => Promise<unknown>
}

export type TreeEntry = {
  path: string
  sha: string
}

type TipEntry = TreeEntry & {
  mode: string
  type: string
}

/** The tip commit of the image branch and the files in its tree. */
export type Tip = {
  sha: string
  message: string
  parentCount: number
  /** When GitHub made the commit, in milliseconds since the epoch. */
  committedAt: number
  isTruncated: boolean
  entries: TipEntry[]
}

export type PublishStep = ValueOf<typeof PUBLISH_STEP>

export type PublishResult =
  | { url: string; failure: null }
  | { url: null; failure: ImageFailureReason }
