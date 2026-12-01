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
 * Normalizes the migrations directory to a path relative to the repository root.
 * @param {string} dir
 */
export function normalizeDir(dir) {
  const parts = dir.replace(/\\/g, '/').split('/').filter((p) => p !== '' && p !== '.');
  if (parts.some((p) => p === '..')) throw new Error(`migrations-dir must stay inside the repository: ${dir}`);
  return parts.join('/');
}

/**
 * Returns the first parent of the merge commit, fetching it when the checkout is shallow.
 * @param {string} cwd
 * @param {string} commit
 */
export async function firstParent(cwd, commit) {
  assertObjectId(commit);
  const parse = async () => {
    try {
      return (await git(cwd, ['rev-parse', '--verify', '--quiet', `${commit}^1^{commit}`])).trim();
    } catch {
      return null;
    }
  };
  let parent = await parse();
  if (!parent) {
    await git(cwd, ['fetch', '--no-tags', '--no-recurse-submodules', '--depth=2', 'origin', commit]);
    parent = await parse();
  }
  if (!parent) throw new Error(`Could not find the first parent of ${commit}. Use actions/checkout with fetch-depth: 2.`);
  return assertObjectId(parent);
}

/**
 * The tree SHA of `dir` at `commit`, or null when the directory does not exist there.
 * @param {string} cwd
 * @param {string} commit
 * @param {string} dir  Normalized, relative to the repository root ('' for the root).
 */
export async function treeSha(cwd, commit, dir) {
  assertObjectId(commit);
  const rev = dir === '' ? `${commit}^{tree}` : `${commit}:${dir}`;
  let sha;
  try {
    sha = (await git(cwd, ['rev-parse', '--verify', '--quiet', rev])).trim();
  } catch {
    return null;
  }
  if (!sha) return null;
  const type = (await git(cwd, ['cat-file', '-t', sha])).trim();
  return type === 'tree' ? assertObjectId(sha) : null;
}

/**
 * Reads the .sql files directly in a tree, sorted by name.
 * @param {string} cwd
 * @param {string|null} tree
 * @returns {Promise<{name: string, sql: string}[]>}
 */
export async function readSqlFiles(cwd, tree) {
  if (!tree) return [];
  const out = await git(cwd, ['ls-tree', '-z', assertObjectId(tree)]);
  const entries = parseLsTree(out)
    .filter((e) => e.type === 'blob' && e.mode !== '120000' && e.name.toLowerCase().endsWith('.sql'))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const files = [];
  for (const e of entries) {
    files.push({ name: e.name, sql: await git(cwd, ['cat-file', 'blob', assertObjectId(e.sha)]) });
  }
  return files;
}

/**
 * Parses `git ls-tree -z` output.
 * @param {string} out
 */
export function parseLsTree(out) {
  return out
    .split('\0')
    .filter(Boolean)
    .map((line) => {
      const tab = line.indexOf('\t');
      const [mode, type, sha] = line.slice(0, tab).split(' ');
      return { mode, type, sha, name: line.slice(tab + 1) };
    });
}
