import * as core from '@actions/core'
import { FORMAT } from './comment/const.ts'
import { isUpToDate } from './comment/marker.ts'
import { buildDiagramTitle, planDiagram, renderDiagram } from './diagram/diagram.ts'
import type { RendererAssets } from './diagram/type.ts'
import { compareMigrations } from './diff/compare.ts'
import { COMPARISON } from './diff/const.ts'
import { buildFingerprint, listFiles, readMigrations, selectFiles } from './git/files.ts'
import { listParents } from './git/git.ts'
import type { Migrations } from './git/type.ts'
import { findComment } from './github/comment.ts'
import { storeDiagram } from './github/imageRef.ts'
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
  const [listed, found] = await Promise.allSettled([
    listMigrations(pr),
    findComment(pr.octokit, pr, pr.inputs.id),
  ])
  // An error from listMigrations says how to fix the workflow, so it wins over an API error.
  if ('reason' in listed) {
    throw listed.reason
  }

  if ('reason' in found) {
    throw found.reason
  }

  const migrations = listed.value
  const comment = found.value
  if (comment && isUpToDate(comment.marker, migrations.key)) {
    return publishSkipped(comment)
  }

  const sides = await readMigrations(pr.workspace, migrations)
  const comparison = await compareMigrations(sides, pr.inputs.dialect)
  if (comparison.kind === COMPARISON.FAILED) {
    await publishFailure(pr, comment, migrations, comparison)
    throw comparison.error
  }

  if (!comparison.diff.hasChanges) {
    return publishNoChanges(pr, comment, migrations)
  }

  const plan = planDiagram(comparison, pr.inputs, buildDiagramTitle(pr, migrations.baseSha))
  const rendered = await renderDiagram(plan, assets)
  const stored = await storeDiagram(pr, rendered)
  await publishChanges(pr, comment, migrations, comparison, stored)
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

  const [baseFiles, headFiles] = await Promise.all([
    listFiles(workspace, baseSha),
    listFiles(workspace, mergeSha),
  ])
  const base = selectFiles(baseFiles, inputs)
  const head = selectFiles(headFiles, inputs)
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
