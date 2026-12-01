import { execFile } from 'node:child_process'
import { MAX_BUFFER, OBJECT_ID } from './const.ts'

/** Runs git without a shell; every argument is passed as-is. */
export const runGit = (cwd: string, args: readonly string[]) =>
  new Promise<string>((resolve, reject) => {
    execFile(
      'git',
      [...args],
      { cwd, maxBuffer: MAX_BUFFER, encoding: 'utf8' },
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
 * The parents of a commit, fetching it with its parents when the checkout is
 * too shallow. Returns an empty list when the commit cannot be found.
 */
export const listParents = async (cwd: string, commit: string) => {
  assertObjectId(commit)
  const known = await readParents(cwd, commit)
  const found = known ?? (await fetchCommit(cwd, commit).then(() => readParents(cwd, commit)))

  return (found ?? []).map(assertObjectId)
}

const fetchCommit = async (cwd: string, commit: string) => {
  try {
    await runGit(cwd, [
      'fetch',
      '--no-tags',
      '--no-recurse-submodules',
      '--depth=2',
      'origin',
      commit,
    ])
  } catch {
    // Fall through: the caller reports what is missing.
  }
}

/** Null when the parents are unknown, so the caller can fetch and try again. */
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

    return parents.length > 0 ? parents : null
  } catch {
    return null
  }
}
