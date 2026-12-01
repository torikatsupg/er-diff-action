import type * as github from '@actions/github'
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

/** The pull request a comment belongs to. */
export type CommentTarget = {
  owner: string
  repo: string
  issueNumber: number
}

export type UploadOptions = {
  path: string
  retentionDays: number
  rootDir: string
  repoUrl: string
  runId: number
}
