import * as core from '@actions/core'
import { FORMAT, SHORT_SHA_LENGTH } from './comment/const.ts'
import { buildExpiry, isUpToDate } from './comment/marker.ts'
import { planDiagram, renderDiagram } from './diagram/diagram.ts'
import type { DiagramResult, RendererAssets } from './diagram/type.ts'
import { compareMigrations } from './diff/compare.ts'
import { buildFingerprint, listFiles, readFiles, selectFiles } from './git/files.ts'
import { listParents } from './git/git.ts'
import type { Migrations } from './git/type.ts'
import { findComment } from './github/comment.ts'
import { publishImage } from './github/imageRef.ts'
import {
  publishChanges,
  publishFailure,
  publishNoChanges,
  publishSkipped,
  setDefaultOutputs,
} from './github/publish.ts'
import { readPullRequest } from './github/pullRequest.ts'
import type { PullRequest } from './github/type.ts'

export const run = async (assets: RendererAssets) => {
  const pr = readPullRequest()
  setDefaultOutputs()
  const migrations = await listMigrations(pr)
  const comment = await findComment(pr.octokit, pr, pr.inputs.id)
  if (comment && isUpToDate(comment.marker, migrations.key)) {
    return publishSkipped(comment)
  }

  const sides = await readMigrations(pr, migrations)
  const comparison = await compareMigrations(sides, pr.inputs.dialect)
  if (comparison.failure) {
    await publishFailure(pr, comment, migrations, comparison.failure)
    throw comparison.failure.error
  }
  if (!comparison.diff.hasChanges) {
    return publishNoChanges(pr, comment, migrations)
  }

  const plan = planDiagram(comparison, pr.inputs, buildTitle(pr, migrations))
  const drawing = await renderDiagram(plan, assets)
  const diagram = await storeDiagram(pr, drawing)
  await publishChanges(pr, comment, migrations, comparison, diagram)
}

const listMigrations = async ({ workspace, mergeSha, inputs }: PullRequest) => {
  const parents = await listParents(workspace, mergeSha)
  const [baseSha] = parents
  if (baseSha === undefined) {
    throw new Error(
      `Could not read the parents of ${mergeSha}. Use actions/checkout with fetch-depth: 2.`,
    )
  }
  // GitHub does not run pull_request workflows while the pull request has conflicts,
  // so the merge commit it checks out always has two parents.
  const mergeParentCount = 2
  if (parents.length !== mergeParentCount) {
    throw new Error(
      `${mergeSha} is not the merge commit of the pull request. Check out the commit of the pull_request event, as actions/checkout does by default.`,
    )
  }
  const base = selectFiles(await listFiles(workspace, baseSha), inputs)
  const head = selectFiles(await listFiles(workspace, mergeSha), inputs)
  core.info(`Base ${baseSha}: ${base.length} migration file(s). Merge ${mergeSha}: ${head.length}.`)
  const { token, ...options } = inputs

  return {
    baseSha,
    base,
    head,
    key: buildFingerprint({
      format: FORMAT,
      options,
      base,
      head,
    }),
  } satisfies Migrations
}

/** Reads the SQL only after the up-to-date check, which needs just the list of files. */
const readMigrations = async ({ workspace }: PullRequest, { base, head }: Migrations) => ({
  base: await readFiles(workspace, base),
  head: await readFiles(workspace, head),
})

const buildTitle = ({ pullNumber, mergeSha, inputs }: PullRequest, { baseSha }: Migrations) =>
  `PR #${pullNumber}: base ${baseSha.slice(0, SHORT_SHA_LENGTH)} → merge ${mergeSha.slice(0, SHORT_SHA_LENGTH)} (${inputs.dialect})`

const storeDiagram = async (pr: PullRequest, drawing: DiagramResult) => {
  if ('omittedReason' in drawing) {
    return drawing
  }
  const expires = buildExpiry(pr.inputs.retentionDays)
  const { url, failure } = await publishImage(pr.octokit, pr, {
    png: drawing.png,
    pullNumber: pr.pullNumber,
    id: pr.inputs.id,
    runId: pr.runId,
    runAttempt: pr.runAttempt,
    expires,
  })
  if (url === null) {
    return { imageFailure: failure }
  }

  return {
    image: {
      url,
      width: drawing.width,
      height: drawing.height,
    },
    expires,
  }
}
