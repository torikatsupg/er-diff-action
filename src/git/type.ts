export type FileEntry = {
  path: string
  sha: string
}

export type SelectOptions = {
  include: readonly string[]
  exclude: readonly string[]
}
