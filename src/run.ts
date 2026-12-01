import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import * as core from '@actions/core'
import * as github from '@actions/github'
import { uploadImage } from './action/artifact.ts'
import { findComment, writeComment } from './action/comment.ts'
import { INPUT_DEFAULT } from './action/const.ts'
import { assertImageBranch, publishImage } from './action/imageBranch.ts'
import { readInputs } from './action/inputs.ts'
import {
  buildChangesBody,
  buildConflictBody,
  buildErrorBody,
  buildNoChangesBody,
} from './comment/body.ts'
import { FORMAT, IMAGE_KIND, SHORT_SHA_LENGTH, SIDE, STATE } from './comment/const.ts'
import { buildExpiry, formatMarker, isUpToDate, parseMarker } from './comment/marker.ts'
import type { Side } from './comment/type.ts'
import { buildDot } from './diagram/dot.ts'
import { createRenderer } from './diagram/render.ts'
import { selectTables } from './diagram/select.ts'
import type { RendererAssets } from './diagram/type.ts'
import { applyRenames, diffSchemas } from './diff/diff.ts'
import { findRisks } from './diff/risk.ts'
import { buildFingerprint, isSameFileList, listFiles, readFiles, selectFiles } from './git/files.ts'
import { listParents } from './git/git.ts'
import type { FileEntry } from './git/type.ts'
import { loadSchema } from './schema/load.ts'
import { MigrationError } from './schema/migrationError.ts'
import { filterEffectiveRenames, findRenames } from './schema/renames.ts'

export const run = async (assets: RendererAssets) => {
  const pullRequestEvent = 'pull_request'
  const { context } = github
  if (context.eventName !== pullRequestEvent) {
    throw new Error(`er-diff-action runs on ${pullRequestEvent} events (got ${context.eventName}).`)
  }
  const pr = context.payload.pull_request
  if (!pr) {
    throw new Error('The event has no pull_request payload.')
  }
  const inputs = readInputs()
  const { id } = inputs
  assertImageBranch(
    inputs.imageBranch,
    [context.payload.repository?.default_branch, pr.base?.ref].filter(
      (name): name is string => typeof name === 'string',
    ),
  )

  const cwd = process.env.GITHUB_WORKSPACE || process.cwd()
  const { owner, repo } = context.repo
  const repoUrl = `${context.serverUrl}/${owner}/${repo}`
  const runUrl = `${repoUrl}/actions/runs/${context.runId}`
  const octokit = github.getOctokit(inputs.token)
  const where = {
    owner,
    repo,
    issueNumber: pr.number,
  }
  const existing = await findComment(octokit, where, (body) => parseMarker(body, id) !== null)
  core.setOutput('skipped', 'false')
  core.setOutput('changed', 'false')

  const headSha = context.sha
  const parents = await listParents(cwd, headSha)
  // The merge commit of a pull request has two parents; one means GitHub could not merge.
  const nonMergeParentCount = 1
  const hasConflict = typeof pr.mergeable === 'boolean' && !pr.mergeable
  if (hasConflict || parents.length === nonMergeParentCount) {
    core.warning('The pull request has conflicts, so there is no merge commit to compare.')
    await writeComment(
      octokit,
      where,
      existing,
      buildConflictBody(
        formatMarker({
          id,
          key: null,
          state: STATE.CONFLICT,
        }),
      ),
    )

    return
  }
  const [baseSha] = parents
  if (baseSha === undefined) {
    throw new Error(
      `Could not read the parents of ${headSha}. Use actions/checkout with fetch-depth: 2.`,
    )
  }

  const pickFiles = async (sha: string) => selectFiles(await listFiles(cwd, sha), inputs)
  const baseFiles = await pickFiles(baseSha)
  const headFiles = await pickFiles(headSha)
  core.info(
    `Base ${baseSha}: ${baseFiles.length} migration file(s). Merge ${headSha}: ${headFiles.length}.`,
  )
  const { token, ...options } = inputs
  const key = buildFingerprint({
    format: FORMAT,
    options,
    base: baseFiles,
    head: headFiles,
  })

  if (existing && isUpToDate(parseMarker(existing.body, id), key)) {
    core.info('The comment already shows these migrations; nothing to do.')
    core.setOutput('skipped', 'true')
    core.setOutput('changed', String(!(existing.body ?? '').includes('No schema changes.')))
    core.setOutput('comment-url', existing.html_url)

    return
  }

  const reportNoChanges = async () => {
    core.info('No schema changes.')
    if (existing) {
      await writeComment(
        octokit,
        where,
        existing,
        buildNoChangesBody(
          formatMarker({
            id,
            key,
            state: STATE.NO_CHANGE,
          }),
        ),
      )
    }
    await core.summary
      .addHeading('ER diagram of schema changes', 3)
      .addRaw('No schema changes.')
      .write()
  }
  if (isSameFileList(baseFiles, headFiles)) {
    await reportNoChanges()

    return
  }

  const loadSide = async (side: Side, sha: string, files: readonly FileEntry[]) => {
    try {
      return await loadSchema(inputs.dialect, await readFiles(cwd, files))
    } catch (err) {
      if (!(err instanceof MigrationError)) {
        throw err
      }
      const body = buildErrorBody({
        marker: formatMarker({
          id,
          key,
          state: STATE.ERROR,
        }),
        side,
        sha,
        file: err.file,
        error: err.detail,
      })
      await writeComment(octokit, where, existing, body)
      await core.summary.addRaw(body).write()
      throw err
    }
  }
  const original = await loadSide(SIDE.BASE, baseSha, baseFiles)
  const after = await loadSide(SIDE.PULL_REQUEST, headSha, headFiles)
  // Table renames are taken from ALTER TABLE ... RENAME TO in the migrations
  // the pull request adds or changes; anything else is compared by name.
  const touched = headFiles.filter(
    (file) => !baseFiles.some((base) => base.path === file.path && base.sha === file.sha),
  )
  const renames = filterEffectiveRenames(
    findRenames(await readFiles(cwd, touched), inputs.dialect),
    original,
    after,
  )
  const before = applyRenames(original, renames)
  const diff = diffSchemas(before, after)
  if (!diff.hasChanges) {
    await reportNoChanges()

    return
  }
  core.setOutput('changed', 'true')

  const risks = findRisks(before, after, diff)
  core.setOutput('risky-changes', String(risks.length))
  const selected = selectTables(before, after, diff, inputs.scope)

  const drawDiagram = async () => {
    if (selected.size === 0) {
      return omit('no tables changed (only objects the diagram does not draw).')
    }
    if (selected.size > inputs.maxTables) {
      return omit(`it would have ${selected.size} tables (max-tables: ${inputs.maxTables}).`)
    }
    const renderer = await createRenderer(assets)
    const dot = buildDot({
      before,
      after,
      diff,
      selected,
      title: `PR #${pr.number}: base ${baseSha.slice(0, SHORT_SHA_LENGTH)} → merge ${headSha.slice(0, SHORT_SHA_LENGTH)} (${inputs.dialect})`,
      edgeStyle: inputs.edgeStyle,
      direction: inputs.direction,
      collapse: inputs.collapse,
    })
    const svg = renderer.renderSvg(dot)
    const { width, height } = renderer.measurePng(svg)
    if (width * height > inputs.maxPixels) {
      return omit(`it would be ${width} × ${height} pixels (max-pixels: ${inputs.maxPixels}).`)
    }
    const png = renderer.renderPng(svg)
    // The artifact may be kept for less time if the repository's own limit is lower.
    const expires = buildExpiry(inputs.retentionDays)
    const embeddedUrl = await publishImage(
      octokit,
      {
        owner,
        repo,
        branch: inputs.imageBranch,
        serverUrl: context.serverUrl,
      },
      {
        png,
        pullNumber: pr.number,
        id,
        key,
        expires,
      },
    )
    const image = embeddedUrl
      ? { kind: IMAGE_KIND.EMBEDDED, url: embeddedUrl, width, height }
      : { kind: IMAGE_KIND.LINK, url: await uploadArtifact(png), width, height }
    core.setOutput('image-url', image.url)

    return {
      image,
      omittedReason: null,
      expires,
    }
  }
  const uploadArtifact = async (png: Uint8Array) => {
    const outDir = path.join(process.env.RUNNER_TEMP || cwd, `er-diff-action-${id}`)
    await mkdir(outDir, { recursive: true })
    const firstAttempt = 1
    const attempt = Number(process.env.GITHUB_RUN_ATTEMPT || firstAttempt)
    const suffix = `${id === INPUT_DEFAULT.ID ? '' : `-${id}`}${attempt > firstAttempt ? `-attempt${attempt}` : ''}`
    const file = path.join(outDir, `er-diff${suffix}.png`)
    await writeFile(file, png)

    return uploadImage({
      path: file,
      retentionDays: inputs.retentionDays,
      rootDir: outDir,
      repoUrl,
      runId: context.runId,
    })
  }
  const { image, omittedReason, expires } = await drawDiagram()
  if (omittedReason) {
    core.info(`The diagram was left out: ${omittedReason}`)
  }

  const marker = formatMarker({
    id,
    key,
    state: image ? STATE.OK : STATE.OVERSIZE,
    expires,
  })
  const body = buildChangesBody({
    marker,
    dialect: inputs.dialect,
    patterns: inputs.include,
    diff,
    risks,
    image,
    omittedReason,
    baseSha,
    headSha,
    runUrl,
  })
  await core.summary.addRaw(body.replace(marker, '')).write()
  await writeComment(octokit, where, existing, body)
}

const omit = (omittedReason: string) => ({
  image: null,
  omittedReason,
  expires: null,
})
