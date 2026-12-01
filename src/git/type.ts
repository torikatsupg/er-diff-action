export type FileEntry = {
  path: string
  sha: string
}

export type SelectOptions = {
  include: readonly string[]
  exclude: readonly string[]
}

/** The migration files of both commits and the fingerprint of what the comment will show. */
export type Migrations = {
  baseSha: string
  base: FileEntry[]
  head: FileEntry[]
  key: string
}
