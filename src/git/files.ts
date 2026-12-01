import { createHash } from 'node:crypto'
import { posix } from 'node:path'
import type { MigrationFile } from '../schema/type.ts'
import {
  BATCH_STATUS,
  GIT_FILE_MODE,
  GIT_OBJECT_TYPE,
  LEADING_DOT_SLASH_OR_SLASH,
  LINE_FEED,
  LITERAL_DIRECTORY_PREFIX,
  TWO_DOTS,
} from './const.ts'
import { assertObjectId, runGit, runGitWithInput } from './git.ts'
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
  const includes = options.include.map((pattern) => {
    const glob = pattern.replace(LEADING_DOT_SLASH_OR_SLASH, '')

    // Most paths of a large repository fail the prefix, which is far cheaper than the glob.
    return { glob, prefix: readLiteralPrefix(glob) }
  })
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
        includes.some(
          ({ glob, prefix }) => file.path.startsWith(prefix) && posix.matchesGlob(file.path, glob),
        ) && !isExcluded(file.path),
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
) => {
  const sqlBySha = await readBlobs(cwd, [...new Set([...base, ...head].map((file) => file.sha))])
  const toMigrationFiles = (files: readonly FileEntry[]) =>
    files.map((file): MigrationFile => {
      const sql = sqlBySha.get(file.sha)
      if (sql === undefined) {
        throw new Error(`git did not print blob ${file.sha} of ${file.path}`)
      }

      return { name: file.path, sql }
    })

  return {
    base: toMigrationFiles(base),
    head: toMigrationFiles(head),
  }
}

/**
 * A fingerprint of the files applied on each side and the options that
 * affect the output. The same key means the same comment.
 */
export const buildFingerprint = (parts: unknown) =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex')

/**
 * `..` can cancel the directory before it, so a pattern that has one, or braces that could
 * form one, has no prefix.
 */
const readLiteralPrefix = (glob: string) =>
  glob.includes('..') || (glob.includes('{') && TWO_DOTS.test(glob))
    ? ''
    : (LITERAL_DIRECTORY_PREFIX.exec(glob)?.[0] ?? '')

/**
 * Reads every blob with one `git cat-file --batch`; a repository can have thousands of files.
 * The SHAs go to stdin one per line, never as arguments.
 */
const readBlobs = async (cwd: string, shas: readonly string[]) => {
  if (shas.length === 0) {
    return new Map<string, string>()
  }

  const out = await runGitWithInput(
    cwd,
    ['cat-file', '--batch'],
    shas.map((sha) => `${assertObjectId(sha)}\n`).join(''),
  )
  let offset = 0

  return new Map(
    shas.map((sha) => {
      const blob = parseBatchEntry(out, offset, sha)
      offset = blob.end

      return [sha, blob.sql]
    }),
  )
}

/**
 * Each entry is `<sha> <type> <size>\n<bytes>\n`, or `<sha> missing\n`. The size counts bytes,
 * so the contents are cut from the Buffer before decoding.
 */
const parseBatchEntry = (out: Buffer, offset: number, sha: string) => {
  const headerEnd = out.indexOf(LINE_FEED, offset)
  if (headerEnd < 0) {
    throw new Error(`git cat-file --batch ended before blob ${sha}`)
  }

  const [name, type, sizeText] = out.toString('utf8', offset, headerEnd).split(' ')
  if (type === BATCH_STATUS.MISSING) {
    throw new Error(`git cat-file --batch could not find blob ${sha} in the checkout`)
  }

  const start = headerEnd + 1
  const end = start + Number(sizeText)
  if (
    name !== sha ||
    type !== GIT_OBJECT_TYPE.BLOB ||
    !Number.isSafeInteger(end) ||
    out[end] !== LINE_FEED
  ) {
    throw new Error(`git cat-file --batch printed an unexpected entry for blob ${sha}`)
  }

  return { sql: out.toString('utf8', start, end), end: end + 1 }
}
