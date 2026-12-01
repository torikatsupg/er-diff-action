import { execFile } from 'node:child_process'
import { always } from '../utils/function.ts'
import { MAX_BUFFER, OBJECT_ID } from './const.ts'

/** Runs git without a shell; every argument is passed as-is. */
export const runGit = (cwd: string, args: readonly string[]) =>
  new Promise<string>((resolve, reject) => {
    execFile(
      'git',
      [...args],
      {
        cwd,
        maxBuffer: MAX_BUFFER,
        encoding: 'utf8',
      },
      settle(args, resolve, reject),
    )
  })

/** Like `runGit`, but writes `input` to git's stdin and returns the raw bytes it prints. */
export const runGitWithInput = (cwd: string, args: readonly string[], input: string) =>
  new Promise<Buffer>((resolve, reject) => {
    const child = execFile(
      'git',
      [...args],
      {
        cwd,
        maxBuffer: MAX_BUFFER,
        encoding: 'buffer',
      },
      settle(args, resolve, reject),
    )
    // git can exit before reading its input (a bad cwd, say). The exit callback reports why,
    // so the broken pipe would only be an unhandled second error.
    child.stdin?.on('error', ignoreError)
    child.stdin?.end(input)
  })

/** Refuses anything but a full object ID, so a SHA from outside never becomes an option or a ref. */
export const assertObjectId = (sha: string) => {
  if (!OBJECT_ID.test(sha)) {
    throw new Error(`Not a commit SHA: ${sha}`)
  }

  return sha
}

/**
 * The parents of a commit. Returns an empty list when the commit or its parents are not
 * in the checkout (too shallow).
 */
export const listParents = async (cwd: string, commit: string) => {
  assertObjectId(commit)

  return (await readParents(cwd, commit)).map(assertObjectId)
}

const settle =
  <T>(args: readonly string[], resolve: (stdout: T) => void, reject: (err: Error) => void) =>
  (err: Error | null, stdout: T, stderr: string | Buffer) => {
    if (err) {
      err.message = `git ${args[0]} failed: ${String(stderr).trim() || err.message.trim()}`
      reject(err)
    } else {
      resolve(stdout)
    }
  }

const ignoreError = always(undefined)

const readParents = async (cwd: string, commit: string) => {
  try {
    const line = (await runGit(cwd, ['rev-list', '--parents', '-n', '1', commit]))
      .trim()
      .split(/\s+/)
    const parents = line.slice(1).filter(Boolean)
    // A shallow boundary hides the parents; make sure they really exist.
    await Promise.all(
      parents.map((parent) => runGit(cwd, ['cat-file', '-e', `${parent}^{commit}`])),
    )

    return parents
  } catch {
    return []
  }
}
