import { setTimeout as sleep } from 'node:timers/promises'
import * as core from '@actions/core'
import {
  BRANCH_NAME,
  DATE_SEPARATORS,
  GIT_ENTRY,
  HEAD_REF,
  HTTP_STATUS,
  IMAGE_COMMIT_MESSAGE,
  IMAGE_FILE_NAME,
  KEY_IN_FILE_NAME,
  LOCK_TTL_MS,
  MAX_BRANCH_NAME,
  MAX_PUBLISH_ATTEMPTS,
  PUBLISH_STEP,
  RETRY_DELAY_MS,
} from './const.ts'
import type {
  Clock,
  ImageTarget,
  ImageToPublish,
  Octokit,
  PublishStep,
  Tip,
  TreeEntry,
} from './type.ts'

const SYSTEM_CLOCK = { now: Date.now, sleep } satisfies Clock

/**
 * Refuses an image-branch the action must not take over: a malformed name, HEAD, or one
 * of the reserved branches (the default branch and the pull request's base). Names are
 * compared ignoring case, because refs on case-insensitive file systems collide that way.
 */
export const assertImageBranch = (branch: string, reserved: readonly string[]) => {
  if (branch.length > MAX_BRANCH_NAME || !BRANCH_NAME.test(branch)) {
    throw new Error(
      `image-branch must be a branch name of letters, digits, ".", "_" and "-", with "/" between parts (got "${branch}").`,
    )
  }
  const clash = [HEAD_REF, ...reserved].find((name) => name.toLowerCase() === branch.toLowerCase())
  if (clash !== undefined) {
    throw new Error(`image-branch must not be ${clash}: the action replaces the branch's history.`)
  }
}

/**
 * Puts the PNG on the image branch and returns a URL that shows it in a comment. Returns
 * null after a warning when the branch cannot be written (read-only token, branch
 * protection, a branch the action did not make, too many collisions), so the caller can
 * fall back to an artifact. The steps are in docs/design/image-branch.md §3.
 */
export const publishImage = async (
  octokit: Octokit,
  target: ImageTarget,
  image: ImageToPublish,
  clock: Clock = SYSTEM_CLOCK,
) => {
  const path = buildImageFileName(image)
  try {
    const { data: blob } = await octokit.rest.git.createBlob({
      owner: target.owner,
      repo: target.repo,
      content: Buffer.from(image.png).toString('base64'),
      encoding: 'base64',
    })
    const file = { path, sha: blob.sha }
    for (let attempt = 1; attempt <= MAX_PUBLISH_ATTEMPTS; attempt++) {
      if (attempt > 1) {
        await clock.sleep(RETRY_DELAY_MS * (1 + Math.random()))
      }
      const step = await tryPublish(octokit, target, file, clock.now())
      if (step === PUBLISH_STEP.DONE) {
        return buildImageUrl(target, path)
      }
      if (step === PUBLISH_STEP.NOT_OURS) {
        return fallBack(
          `the branch ${target.branch} has commits or files the action did not write. Choose another image-branch or delete that branch.`,
        )
      }
    }

    return fallBack(
      `the branch ${target.branch} kept changing under other jobs (${MAX_PUBLISH_ATTEMPTS} attempts).`,
    )
  } catch (err) {
    if (!hasHttpStatus(err)) {
      throw err
    }

    return fallBack(
      `writing to the branch ${target.branch} failed (${err.status}: ${err.message}). ` +
        'The workflow needs "contents: write"; pull requests from forks get a read-only token.',
    )
  }
}

const buildImageFileName = ({ expires, pullNumber, id, key }: ImageToPublish) => {
  const name = `${expires.replace(DATE_SEPARATORS, '')}-pr${pullNumber}-${id}-${key.slice(0, KEY_IN_FILE_NAME)}.png`
  if (!IMAGE_FILE_NAME.test(name)) {
    throw new Error(`Invalid image file name: ${name}`)
  }

  return name
}

const tryPublish = async (
  octokit: Octokit,
  target: ImageTarget,
  file: TreeEntry,
  now: number,
): Promise<PublishStep> => {
  const tip = await readTip(octokit, target)
  if (tip === null) {
    const tree = await createTree(octokit, target, [file])
    const commit = await createCommit(octokit, target, tree, [])
    const isCreated = await isAccepted(
      octokit.rest.git.createRef({
        owner: target.owner,
        repo: target.repo,
        ref: `refs/${branchRef(target)}`,
        sha: commit,
      }),
    )

    return isCreated ? confirm(octokit, target, file) : PUBLISH_STEP.RETRY
  }
  if (!isOurs(tip)) {
    return PUBLISH_STEP.NOT_OURS
  }
  if (tip.parentCount > 0) {
    // NaN (an unreadable commit date) counts as a fresh lock: waiting is the safe side.
    const isStale = now - tip.committedAt >= LOCK_TTL_MS
    if (!isStale) {
      return PUBLISH_STEP.RETRY
    }
    core.info(`Taking over a lock on ${target.branch} left by a job that did not finish.`)
  }
  const kept = tip.entries.filter((entry) => entry.path !== file.path && !hasExpired(entry, now))
  const tree = await createTree(octokit, target, [...kept, file])
  const lock = await createCommit(octokit, target, tree, [tip.sha])
  const replacement = await createCommit(octokit, target, tree, [])
  // The fast-forward succeeds only if nobody moved the branch since it was read; while the
  // tip has a parent, other jobs wait, so the forced update below cannot drop their images.
  const isLocked = await isAccepted(
    octokit.rest.git.updateRef({
      owner: target.owner,
      repo: target.repo,
      ref: branchRef(target),
      sha: lock,
      force: false,
    }),
  )
  if (!isLocked) {
    return PUBLISH_STEP.RETRY
  }
  await octokit.rest.git.updateRef({
    owner: target.owner,
    repo: target.repo,
    ref: branchRef(target),
    sha: replacement,
    force: true,
  })

  return confirm(octokit, target, file)
}

const readTip = async (octokit: Octokit, target: ImageTarget): Promise<Tip | null> => {
  const { owner, repo } = target
  const ref = await octokit.rest.git
    .getRef({ owner, repo, ref: branchRef(target) })
    .catch((err: unknown) => {
      if (hasHttpStatus(err) && err.status === HTTP_STATUS.NOT_FOUND) {
        return null
      }
      throw err
    })
  if (ref === null) {
    return null
  }
  const { data: commit } = await octokit.rest.git.getCommit({
    owner,
    repo,
    commit_sha: ref.data.object.sha,
  })
  const { data: tree } = await octokit.rest.git.getTree({ owner, repo, tree_sha: commit.tree.sha })

  return {
    sha: commit.sha,
    message: commit.message,
    parentCount: commit.parents.length,
    committedAt: Date.parse(commit.committer.date),
    isTruncated: tree.truncated,
    entries: tree.tree.map((entry) => ({
      path: entry.path,
      mode: entry.mode,
      type: entry.type,
      sha: entry.sha,
    })),
  }
}

/** The only ref the action writes. */
const branchRef = ({ branch }: ImageTarget) => `heads/${branch}`

const createTree = async (
  octokit: Octokit,
  { owner, repo }: ImageTarget,
  entries: readonly TreeEntry[],
) => {
  const { data } = await octokit.rest.git.createTree({
    owner,
    repo,
    tree: entries.map((entry) => ({
      path: entry.path,
      mode: GIT_ENTRY.MODE,
      type: GIT_ENTRY.TYPE,
      sha: entry.sha,
    })),
  })

  return data.sha
}

const createCommit = async (
  octokit: Octokit,
  { owner, repo }: ImageTarget,
  tree: string,
  parents: string[],
) => {
  const { data } = await octokit.rest.git.createCommit({
    owner,
    repo,
    message: IMAGE_COMMIT_MESSAGE,
    tree,
    parents,
  })

  return data.sha
}

/** False when GitHub refuses the ref update because the ref moved or already exists (422). */
const isAccepted = async (request: Promise<unknown>) => {
  try {
    await request

    return true
  } catch (err) {
    if (hasHttpStatus(err) && err.status === HTTP_STATUS.UNPROCESSABLE) {
      return false
    }
    throw err
  }
}

const confirm = async (octokit: Octokit, target: ImageTarget, file: TreeEntry) => {
  const tip = await readTip(octokit, target)
  const hasFile = tip?.entries.some((entry) => entry.path === file.path && entry.sha === file.sha)

  return hasFile ? PUBLISH_STEP.DONE : PUBLISH_STEP.RETRY
}

const isOurs = (tip: Tip) =>
  tip.message.trim() === IMAGE_COMMIT_MESSAGE &&
  tip.parentCount <= 1 &&
  !tip.isTruncated &&
  tip.entries.every(
    (entry) =>
      entry.type === GIT_ENTRY.TYPE &&
      entry.mode === GIT_ENTRY.MODE &&
      IMAGE_FILE_NAME.test(entry.path),
  )

const hasExpired = ({ path }: TreeEntry, now: number) => {
  const match = IMAGE_FILE_NAME.exec(path)
  if (!match) {
    return false
  }
  const [, year, month, day, hour, minute, second] = match

  return Date.parse(`${year}-${month}-${day}T${hour}:${minute}:${second}Z`) <= now
}

const buildImageUrl = ({ serverUrl, owner, repo, branch }: ImageTarget, path: string) =>
  `${serverUrl}/${owner}/${repo}/raw/${branch}/${path}`

const fallBack = (reason: string) => {
  core.warning(
    `The diagram is linked as a workflow artifact instead of shown in the comment: ${reason}`,
  )

  return null
}

const hasHttpStatus = (err: unknown): err is Error & { status: number } =>
  err instanceof Error && 'status' in err && typeof err.status === 'number'
