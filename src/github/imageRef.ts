import * as core from '@actions/core'
import { IMAGE_FAILURE, STORED_DIAGRAM } from '../comment/const.ts'
import { buildExpiry } from '../comment/marker.ts'
import { DIAGRAM } from '../diagram/const.ts'
import type { DiagramResult } from '../diagram/type.ts'
import {
  DATE_SEPARATORS,
  GIT_ENTRY,
  HTTP_STATUS,
  IMAGE_COMMIT_MESSAGE,
  IMAGE_REF_NAME,
  IMAGE_REF_PREFIX,
} from './const.ts'
import type { ImageRefName, ImageTarget, Octokit, PullRequest } from './type.ts'

/**
 * Stores the rendered PNG under its own image ref. When GitHub refuses the write (a read-only
 * token, no contents: write), logs a warning and returns why instead of the image.
 * See docs/design/image-ref.md.
 */
export const storeDiagram = async (pr: PullRequest, rendered: DiagramResult, now = new Date()) => {
  if (rendered.kind === DIAGRAM.OMITTED) {
    return {
      kind: STORED_DIAGRAM.OMITTED,
      reason: rendered.reason,
    }
  }

  const expires = buildExpiry(pr.inputs.retentionDays, now)
  const name = buildRefName(pr, expires)
  const fileName = `pr${pr.pullNumber}-${pr.inputs.id}.png`
  const commit = await storeImage(pr.octokit, pr, name, fileName, rendered.png).catch(reportFailure)
  if (typeof commit !== 'string') {
    return commit
  }

  await removeOldImages(pr.octokit, pr, name, now.getTime())

  return {
    kind: STORED_DIAGRAM.STORED,
    image: {
      url: `${pr.serverUrl}/${pr.owner}/${pr.repo}/raw/${commit}/${fileName}`,
      width: rendered.width,
      height: rendered.height,
    },
    expires,
  }
}

const buildRefName = ({ pullNumber, inputs, runId, runAttempt }: PullRequest, expires: string) => {
  const name = `${expires.replace(DATE_SEPARATORS, '')}-pr${pullNumber}-${inputs.id}-r${runId}-${runAttempt}`
  if (!IMAGE_REF_NAME.test(name)) {
    throw new Error(`Invalid image ref name: ${name}`)
  }

  return name
}

const storeImage = async (
  octokit: Octokit,
  { owner, repo }: ImageTarget,
  name: string,
  fileName: string,
  png: Uint8Array,
) => {
  const { data: blob } = await octokit.rest.git.createBlob({
    owner,
    repo,
    content: Buffer.from(png).toString('base64'),
    encoding: 'base64',
  })
  const { data: tree } = await octokit.rest.git.createTree({
    owner,
    repo,
    tree: [
      {
        path: fileName,
        mode: GIT_ENTRY.MODE,
        type: GIT_ENTRY.TYPE,
        sha: blob.sha,
      },
    ],
  })
  const { data: commit } = await octokit.rest.git.createCommit({
    owner,
    repo,
    message: IMAGE_COMMIT_MESSAGE,
    tree: tree.sha,
    parents: [],
  })
  await octokit.rest.git.createRef({
    owner,
    repo,
    ref: `refs/${buildImageRef(name)}`,
    sha: commit.sha,
  })

  return commit.sha
}

/** The only refs the action writes or deletes. */
const buildImageRef = (name: string) => `${IMAGE_REF_PREFIX}${name}`

const reportFailure = (err: unknown) => {
  if (!hasHttpStatus(err)) {
    throw err
  }

  const isDenied = err.status === HTTP_STATUS.FORBIDDEN || err.status === HTTP_STATUS.NOT_FOUND
  core.warning(
    `The comment shows no diagram: storing the image failed (${err.status}: ${err.message}).` +
      (isDenied
        ? ' The workflow needs "contents: write"; pull requests from forks get a read-only token.'
        : ''),
  )

  return {
    kind: STORED_DIAGRAM.FAILED,
    failure: isDenied ? IMAGE_FAILURE.NO_PERMISSION : IMAGE_FAILURE.ERROR,
  }
}

/**
 * Later runs' images stay: their comment may already point at them. A failure only costs
 * the cleanup, so it is a warning.
 */
const removeOldImages = async (
  octokit: Octokit,
  target: ImageTarget,
  ownName: string,
  now: number,
) => {
  const { owner, repo } = target
  const own = parseRefName(ownName)
  try {
    const refs = await octokit.paginate(octokit.rest.git.listMatchingRefs, {
      owner,
      repo,
      ref: IMAGE_REF_PREFIX,
    })
    const fullPrefix = `refs/${IMAGE_REF_PREFIX}`
    const oldNames = refs
      .filter(({ ref }) => ref.startsWith(fullPrefix))
      .map(({ ref }) => ref.slice(fullPrefix.length))
      .filter((name) => {
        const other = parseRefName(name)

        return other !== null && own !== null && isOld(other, own, now)
      })
    for (const name of oldNames) {
      await octokit.rest.git
        .deleteRef({
          owner,
          repo,
          ref: buildImageRef(name),
        })
        .catch((err: unknown) => {
          // Another job removed it first.
          if (
            hasHttpStatus(err) &&
            (err.status === HTTP_STATUS.NOT_FOUND || err.status === HTTP_STATUS.UNPROCESSABLE)
          ) {
            return
          }
          throw err
        })
    }
  } catch (err) {
    if (!hasHttpStatus(err)) {
      throw err
    }
    core.warning(`Old diagram images were not removed (${err.status}: ${err.message}).`)
  }
}

const parseRefName = (name: string): ImageRefName | null => {
  const match = IMAGE_REF_NAME.exec(name)
  if (!match) {
    return null
  }
  const [, year, month, day, hour, minute, second, pullNumber, id, runId, runAttempt] = match

  return {
    expiresAt: Date.parse(`${year}-${month}-${day}T${hour}:${minute}:${second}Z`),
    pullNumber: Number(pullNumber),
    id: id ?? '',
    runId: Number(runId),
    runAttempt: Number(runAttempt),
  }
}

const isOld = (other: ImageRefName, own: ImageRefName, now: number) => {
  if (other.expiresAt <= now) {
    return true
  }
  const isSameComment = other.pullNumber === own.pullNumber && other.id === own.id
  const isEarlierRun =
    other.runId < own.runId || (other.runId === own.runId && other.runAttempt < own.runAttempt)

  return isSameComment && isEarlierRun
}

const hasHttpStatus = (err: unknown): err is Error & { status: number } =>
  err instanceof Error && 'status' in err && typeof err.status === 'number'
