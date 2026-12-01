import type * as github from '@actions/github'
import type { ImageFailureReason, Marker } from '../comment/type.ts'
import type { Scope } from '../diagram/type.ts'
import type { Dialect } from '../schema/type.ts'

export type Octokit = ReturnType<typeof github.getOctokit>

export type Inputs = {
  dialect: Dialect
  include: string[]
  exclude: string[]
  scope: Scope
  maxTables: number
  retentionDays: number
  collapse: boolean
  id: string
  token: string
}

export type CommentTarget = {
  owner: string
  repo: string
  pullNumber: number
}

/** This action's comment on the pull request, found by its marker. */
export type OwnComment = {
  id: number
  url: string
  marker: Marker
}

export type ImageTarget = {
  owner: string
  repo: string
  /** e.g. https://github.com */
  serverUrl: string
}

/** The pull request this run is for, and what the run needs to read it and write to it. */
export type PullRequest = CommentTarget &
  ImageTarget & {
    /** The merge commit GitHub checks out for the pull_request event. */
    mergeSha: string
    workspace: string
    runId: number
    runAttempt: number
    runUrl: string
    inputs: Inputs
    octokit: Octokit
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
