import * as core from '@actions/core'
import { parseMarker } from '../comment/marker.ts'
import { COMMENT_PAGE_SIZE, HTTP_STATUS, USER_TYPE } from './const.ts'
import type { CommentTarget, Octokit } from './type.ts'

/**
 * Finds this action's comment: one written by a bot that carries the marker with this id.
 * Comments by people are ignored, so nobody can plant a marker to suppress the diagram.
 */
export const findComment = async (
  octokit: Octokit,
  { owner, repo, pullNumber }: CommentTarget,
  id: string,
) => {
  for (let page = 1; ; page++) {
    const { data } = await octokit.rest.issues.listComments({
      owner,
      repo,
      issue_number: pullNumber,
      per_page: COMMENT_PAGE_SIZE,
      page,
    })
    const [found] = data.flatMap((comment) => {
      const marker = comment.user?.type === USER_TYPE.BOT ? parseMarker(comment.body, id) : null

      return marker
        ? [
            {
              id: comment.id,
              url: comment.html_url,
              marker,
            },
          ]
        : []
    })
    if (found) {
      return found
    }

    if (data.length < COMMENT_PAGE_SIZE) {
      return null
    }
  }
}

/**
 * Creates or updates the comment and returns its URL. A read-only token (pull
 * requests from forks) cannot comment; that is reported as a warning and
 * returns null, and the job summary still has the result.
 */
export const writeComment = async (
  octokit: Octokit,
  { owner, repo, pullNumber }: CommentTarget,
  existing: { id: number } | null,
  body: string,
) => {
  try {
    const { data } = existing
      ? await octokit.rest.issues.updateComment({
          owner,
          repo,
          comment_id: existing.id,
          body,
        })
      : await octokit.rest.issues.createComment({
          owner,
          repo,
          issue_number: pullNumber,
          body,
        })

    return data.html_url
  } catch (err) {
    if (!isForbidden(err)) {
      throw err
    }

    core.warning(
      'Could not write the pull request comment (403). Pull requests from forks get a read-only token; ' +
        'the result is in the job summary instead.',
    )

    return null
  }
}

const isForbidden = (err: unknown) =>
  typeof err === 'object' && err !== null && 'status' in err && err.status === HTTP_STATUS.FORBIDDEN
