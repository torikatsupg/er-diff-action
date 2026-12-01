import { setTimeout as sleep } from 'node:timers/promises'
import * as core from '@actions/core'
import { IMAGE_FAILURE } from '../comment/const.ts'
import type { ImageFailureReason } from '../comment/type.ts'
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
  REF_WRITE,
  RETRY_DELAY_MS,
} from './const.ts'
import type {
  Clock,
  ImageTarget,
  ImageToPublish,
  Octokit,
  PublishResult,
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
 * Puts the PNG on the image branch and returns a URL that shows it in a comment. When the
 * branch cannot be written (read-only token, branch protection, a branch the action did
 * not make, too many collisions) it logs a warning and returns why instead, so the comment
 * can say what to fix. The steps are in docs/design/image-branch.md §3.
 */
export const publishImage = async (
  octokit: Octokit,
  target: ImageTarget,
  image: ImageToPublish,
  clock: Clock = SYSTEM_CLOCK,
): Promise<PublishResult> => {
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
      switch (step) {
        case PUBLISH_STEP.DONE:
          return { url: buildImageUrl(target, path), failure: null }
        case PUBLISH_STEP.NOT_OURS:
          return fail(
            IMAGE_FAILURE.NOT_OURS,
            `the branch ${target.branch} has commits or files the action did not write.`,
          )
        case PUBLISH_STEP.REFUSED:
          return fail(
            IMAGE_FAILURE.REFUSED,
            `GitHub refused to update the branch ${target.branch} (branch protection or a ruleset).`,
          )
      }
    }

    return fail(
      IMAGE_FAILURE.BUSY,
      `the branch ${target.branch} kept changing under other jobs (${MAX_PUBLISH_ATTEMPTS} attempts).`,
    )
  } catch (err) {
    if (!hasHttpStatus(err)) {
      throw err
    }
    const detail = `writing to the branch ${target.branch} failed (${err.status}: ${err.message}).`

    return err.status === HTTP_STATUS.FORBIDDEN || err.status === HTTP_STATUS.NOT_FOUND
      ? fail(
          IMAGE_FAILURE.NO_PERMISSION,
          `${detail} The workflow needs "contents: write"; pull requests from forks get a read-only token.`,
        )
      : fail(IMAGE_FAILURE.ERROR, detail)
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
    const created = await writeRef(
      octokit.rest.git.createRef({
        owner: target.owner,
        repo: target.repo,
        ref: `refs/${branchRef(target)}`,
        sha: commit,
      }),
    )
    if (created === REF_WRITE.DONE) {
      return confirm(octokit, target, file)
    }
    // 422 also means "already exists": only a branch that appeared meanwhile is worth a retry.
    const isRace =
      created === REF_WRITE.UNPROCESSABLE && (await readRefSha(octokit, target)) !== null

    return isRace ? PUBLISH_STEP.RETRY : PUBLISH_STEP.REFUSED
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
  const locked = await writeRef(
    octokit.rest.git.updateRef({
      owner: target.owner,
      repo: target.repo,
      ref: branchRef(target),
      sha: lock,
      force: false,
    }),
  )
  if (locked !== REF_WRITE.DONE) {
    // A fast-forward refused while the branch stayed where it was is a rule, not a race.
    const isRace =
      locked === REF_WRITE.UNPROCESSABLE && (await readRefSha(octokit, target)) !== tip.sha

    return isRace ? PUBLISH_STEP.RETRY : PUBLISH_STEP.REFUSED
  }
  const replaced = await writeRef(
    octokit.rest.git.updateRef({
      owner: target.owner,
      repo: target.repo,
      ref: branchRef(target),
      sha: replacement,
      force: true,
    }),
  )

  return replaced === REF_WRITE.DONE ? confirm(octokit, target, file) : PUBLISH_STEP.REFUSED
}

const readTip = async (octokit: Octokit, target: ImageTarget): Promise<Tip | null> => {
  const { owner, repo } = target
  const sha = await readRefSha(octokit, target)
  if (sha === null) {
    return null
  }
  const { data: commit } = await octokit.rest.git.getCommit({ owner, repo, commit_sha: sha })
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

const readRefSha = async (octokit: Octokit, target: ImageTarget) => {
  const { owner, repo } = target
  try {
    const { data } = await octokit.rest.git.getRef({ owner, repo, ref: branchRef(target) })

    return data.object.sha
  } catch (err) {
    if (hasHttpStatus(err) && err.status === HTTP_STATUS.NOT_FOUND) {
      return null
    }
    throw err
  }
}

/** Turns the HTTP error of a ref update into a result; the reason goes to the log. */
const writeRef = async (request: Promise<unknown>) => {
  try {
    await request

    return REF_WRITE.DONE
  } catch (err) {
    if (!hasHttpStatus(err)) {
      throw err
    }
    core.info(`GitHub did not update the ref (${err.status}: ${err.message}).`)

    return err.status === HTTP_STATUS.UNPROCESSABLE ? REF_WRITE.UNPROCESSABLE : REF_WRITE.FAILED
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

const fail = (failure: ImageFailureReason, detail: string) => {
  core.warning(`The comment shows no diagram: ${detail}`)

  return { url: null, failure }
}

const hasHttpStatus = (err: unknown): err is Error & { status: number } =>
  err instanceof Error && 'status' in err && typeof err.status === 'number'
