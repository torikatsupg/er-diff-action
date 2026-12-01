import { createHash } from 'node:crypto'
import { posix } from 'node:path'
import type { MigrationFile } from '../schema/type.ts'
import { GIT_FILE_MODE, GIT_OBJECT_TYPE, LEADING_DOT_SLASH_OR_SLASH } from './const.ts'
import { assertObjectId, runGit } from './git.ts'
import { orderFiles } from './order.ts'
import type { FileEntry, Migrations, SelectOptions } from './type.ts'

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
  const includes = options.include.map((pattern) => pattern.replace(LEADING_DOT_SLASH_OR_SLASH, ''))
  const excludes = options.exclude.map((pattern) => ({
    glob: pattern.replace(LEADING_DOT_SLASH_OR_SLASH, ''),
    // Decided on the pattern as written, so "./x.down.sql" is anchored to the root like "db/x.down.sql".
    isMatchedByName: !pattern.includes(posix.sep),
  }))
  const isExcluded = (path: string) =>
    excludes.some(
      ({ glob, isMatchedByName }) =>
        posix.matchesGlob(path, glob) ||
        (isMatchedByName && posix.matchesGlob(posix.basename(path), glob)),
    )

  return orderFiles(
    all.filter(
      (file) =>
        includes.some((glob) => posix.matchesGlob(file.path, glob)) && !isExcluded(file.path),
    ),
  )
}

/**
 * Reads the SQL of both sides. It runs only after the up-to-date check, which needs
 * just the list of files.
 */
export const readMigrations = async (
  cwd: string,
  { base, head }: Pick<Migrations, 'base' | 'head'>,
) => ({
  base: await readFiles(cwd, base),
  head: await readFiles(cwd, head),
})

/**
 * A fingerprint of the files applied on each side and the options that
 * affect the output. The same key means the same comment.
 */
export const buildFingerprint = (parts: unknown) =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex')

/** Reads the files one after another; a repository can have thousands of them. */
const readFiles = (cwd: string, files: readonly FileEntry[]) =>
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
