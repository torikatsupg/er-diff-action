import { execFile } from 'node:child_process'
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
      (err, stdout, stderr) => {
        if (err) {
          err.message = `git ${args[0]} failed: ${String(stderr || err.message).trim()}`
          reject(err)
        } else {
          resolve(stdout)
        }
      },
    )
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
