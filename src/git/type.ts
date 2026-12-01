import type { ValueOf } from '../utils/types.ts'
import type { ORDER } from './const.ts'

export type Order = ValueOf<typeof ORDER>

export type FileEntry = {
  path: string
  sha: string
}

export type SelectOptions = {
  include: readonly string[]
  exclude: readonly string[]
  order: Order
}

/** Where `{`, `}` and `,` stand in the pattern decides what they mean, so the scan carries this. */
export type GlobToken = {
  source: string
  width: number
  braces: number
}
