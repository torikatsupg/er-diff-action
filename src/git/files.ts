import { createHash } from 'node:crypto'
import type { MigrationFile } from '../schema/type.ts'
import { GIT_FILE_MODE, GIT_OBJECT_TYPE, PATH_SEPARATOR } from './const.ts'
import { assertObjectId, runGit } from './git.ts'
import { globToRegExp } from './glob.ts'
import { orderFiles } from './order.ts'
import { getBaseName } from './path.ts'
import type { FileEntry, SelectOptions } from './type.ts'

/** Lists every regular file of a commit with its blob SHA. Symbolic links are skipped. */
export const listFiles = async (cwd: string, commit: string) => {
  const out = await runGit(cwd, ['ls-tree', '-r', '-z', '--full-tree', assertObjectId(commit)])

  return out
    .split('\0')
    .filter(Boolean)
    .map((line) => {
      const tab = line.indexOf('\t')
      const [mode, type, sha] = line.slice(0, tab).split(' ')

      return { mode, type, sha: sha ?? '', path: line.slice(tab + 1) }
    })
    .filter((entry) => entry.type === GIT_OBJECT_TYPE.BLOB && entry.mode !== GIT_FILE_MODE.SYMLINK)
    .map(({ path, sha }): FileEntry => ({ path, sha }))
}

/** Picks the migration files among the files of a commit and puts them in apply order. */
export const selectFiles = (all: readonly FileEntry[], options: SelectOptions) => {
  const includes = options.include.map(globToRegExp)
  const excludes = options.exclude.map((pattern) => ({
    matcher: globToRegExp(pattern),
    // An exclude pattern without "/" also matches the file name alone, so "*.down.sql" works anywhere.
    isMatchedByName: !pattern.includes(PATH_SEPARATOR),
  }))
  const isExcluded = (path: string) =>
    excludes.some(
      ({ matcher, isMatchedByName }) =>
        matcher.test(path) || (isMatchedByName && matcher.test(getBaseName(path))),
    )

  return orderFiles(
    all.filter(
      (file) => includes.some((matcher) => matcher.test(file.path)) && !isExcluded(file.path),
    ),
    options.order,
  )
}

/** Reads the files one after another; a repository can have thousands of them. */
export const readFiles = (cwd: string, files: readonly FileEntry[]) =>
  files.reduce<Promise<MigrationFile[]>>(
    async (previous, file) => [
      ...(await previous),
      {
        name: file.path,
        sql: await runGit(cwd, ['cat-file', 'blob', assertObjectId(file.sha)]),
      },
    ],
    Promise.resolve([]),
  )

/**
 * A fingerprint of the files applied on each side and the options that
 * affect the output. The same key means the same comment.
 */
export const buildFingerprint = (parts: unknown) =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex')

export const isSameFileList = (a: readonly FileEntry[], b: readonly FileEntry[]) =>
  a.length === b.length && a.every((file, i) => file.path === b[i]?.path && file.sha === b[i]?.sha)
