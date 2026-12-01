import { createHash } from 'node:crypto'
import { posix } from 'node:path'
import type { MigrationFile } from '../schema/type.ts'
import { GIT_FILE_MODE, GIT_OBJECT_TYPE, LEADING_DOT_SLASH_OR_SLASH } from './const.ts'
import { assertObjectId, runGit } from './git.ts'
import { orderFiles } from './order.ts'
import type { FileEntry, SelectOptions } from './type.ts'

/** A symbolic link's blob is its target path, not SQL, so links are skipped. */
export const listFiles = async (cwd: string, commit: string) => {
  const out = await runGit(cwd, ['ls-tree', '-r', '-z', '--full-tree', assertObjectId(commit)])

  return out
    .split('\0')
    .filter(Boolean)
    .map((line) => {
      const tab = line.indexOf('\t')
      const [mode, type, sha] = line.slice(0, tab).split(' ')

      return {
        mode,
        type,
        sha: sha ?? '',
        path: line.slice(tab + 1),
      }
    })
    .filter((entry) => entry.type === GIT_OBJECT_TYPE.BLOB && entry.mode !== GIT_FILE_MODE.SYMLINK)
    .map(({ path, sha }): FileEntry => ({ path, sha }))
}

export const selectFiles = (all: readonly FileEntry[], options: SelectOptions) => {
  const isIncluded = (path: string) =>
    options.include.some((pattern) => posix.matchesGlob(path, normalizePattern(pattern)))
  const isExcluded = (path: string) =>
    options.exclude.some((pattern) => {
      const normalized = normalizePattern(pattern)

      return (
        posix.matchesGlob(path, normalized) ||
        // A pattern without "/" also matches the file name alone, so "*.down.sql" works anywhere.
        (!normalized.includes(posix.sep) && posix.matchesGlob(posix.basename(path), normalized))
      )
    })

  return orderFiles(all.filter((file) => isIncluded(file.path) && !isExcluded(file.path)))
}

const normalizePattern = (pattern: string) => pattern.replace(LEADING_DOT_SLASH_OR_SLASH, '')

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
