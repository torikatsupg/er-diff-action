import * as github from '@actions/github'
import { PULL_REQUEST_EVENT } from './const.ts'
import { readInputs } from './inputs.ts'
import type { PullRequest } from './type.ts'

export const readPullRequest = () => {
  const { context } = github
  if (context.eventName !== PULL_REQUEST_EVENT) {
    throw new Error(
      `er-diff-action runs on ${PULL_REQUEST_EVENT} events (got ${context.eventName}).`,
    )
  }

  const payload = context.payload.pull_request
  if (!payload) {
    throw new Error('The event has no pull_request payload.')
  }

  const inputs = readInputs()
  const { owner, repo } = context.repo

  return {
    owner,
    repo,
    pullNumber: payload.number,
    serverUrl: context.serverUrl,
    mergeSha: context.sha,
    workspace: process.env.GITHUB_WORKSPACE || process.cwd(),
    runId: context.runId,
    runAttempt: context.runAttempt,
    runUrl: `${context.serverUrl}/${owner}/${repo}/actions/runs/${context.runId}`,
    inputs,
    octokit: github.getOctokit(inputs.token),
  } satisfies PullRequest
}
