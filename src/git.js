import { execFile } from 'node:child_process';

const OBJECT_ID = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

/**
 * Runs git without a shell; every argument is passed as-is.
 * @param {string} cwd
 * @param {string[]} args
 * @returns {Promise<string>}
 */
export function git(cwd, args) {
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd, maxBuffer: 256 * 1024 * 1024, encoding: 'utf8' }, (err, stdout, stderr) => {
      if (err) {
        err.message = `git ${args[0]} failed: ${String(stderr || err.message).trim()}`;
        reject(err);
      } else {
        resolve(stdout);
      }
    });
  });
}

/** @param {string} sha */
export function assertObjectId(sha) {
  if (!OBJECT_ID.test(sha)) throw new Error(`Not a commit SHA: ${sha}`);
  return sha;
}

/**
 * The parents of a commit, fetching it with its parents when the checkout is
 * too shallow. Returns an empty list when the commit cannot be found.
 *
 * @param {string} cwd
 * @param {string} commit
 * @returns {Promise<string[]>}
 */
export async function parents(cwd, commit) {
  assertObjectId(commit);
  const read = async () => {
    try {
      const line = (await git(cwd, ['rev-list', '--parents', '-n', '1', commit])).trim().split(/\s+/);
      const list = line.slice(1).filter(Boolean);
      // A shallow boundary hides the parents; make sure they really exist.
      for (const p of list) await git(cwd, ['cat-file', '-e', `${p}^{commit}`]);
      return list.length > 0 ? list : null;
    } catch {
      return null;
    }
  };
  let list = await read();
  if (!list) {
    try {
      await git(cwd, ['fetch', '--no-tags', '--no-recurse-submodules', '--depth=2', 'origin', commit]);
    } catch {
      // Fall through: the caller reports what is missing.
    }
    list = await read();
  }
  return (list ?? []).map(assertObjectId);
}
