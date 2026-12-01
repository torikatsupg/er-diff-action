import * as core from '@actions/core'
import * as github from '@actions/github'
import { findComment, writeComment } from './action/comment.ts'
import { publishImage } from './action/imageRef.ts'
import { readInputs } from './action/inputs.ts'
import { buildChangesBody, buildErrorBody, buildNoChangesBody } from './comment/body.ts'
import { FORMAT, SHORT_SHA_LENGTH, SIDE } from './comment/const.ts'
import { buildExpiry, formatMarker, isUpToDate, parseMarker } from './comment/marker.ts'
import type { Side } from './comment/type.ts'
import { MAX_PIXELS } from './diagram/const.ts'
import { buildDot } from './diagram/dot.ts'
import { createRenderer } from './diagram/render.ts'
import { selectTables } from './diagram/select.ts'
import type { RendererAssets } from './diagram/type.ts'
import { applyRenames, diffSchemas } from './diff/diff.ts'
import { findRisks } from './diff/risk.ts'
import { buildFingerprint, listFiles, readFiles, selectFiles } from './git/files.ts'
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
  core.setOutput('skipped', 'false')
  core.setOutput('changed', 'false')

  const headSha = context.sha
  const parents = await listParents(cwd, headSha)
  const [baseSha] = parents
  if (baseSha === undefined) {
    throw new Error(
      `Could not read the parents of ${headSha}. Use actions/checkout with fetch-depth: 2.`,
    )
  }
  // GitHub does not run pull_request workflows while the pull request has conflicts,
  // so the merge commit it checks out always has two parents.
  const mergeParentCount = 2
  if (parents.length !== mergeParentCount) {
    throw new Error(
      `${headSha} is not the merge commit of the pull request. Check out the commit of the pull_request event, as actions/checkout does by default.`,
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

  const existing = await findComment(octokit, where, (body) => parseMarker(body, id) !== null)
  const previous = parseMarker(existing?.body, id)
  if (existing && previous && isUpToDate(previous, key)) {
    core.info('The comment already shows these migrations; nothing to do.')
    core.setOutput('skipped', 'true')
    core.setOutput('changed', String(previous.hasChanges))
    core.setOutput('comment-url', existing.html_url)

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
          key: null,
          hasChanges: false,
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
    await findRenames(
      await readFiles(cwd, headFiles),
      new Set(touched.map((file) => file.path)),
      inputs.dialect,
    ),
    original,
    after,
  )
  const before = applyRenames(original, renames)
  const diff = diffSchemas(before, after)
  if (!diff.hasChanges) {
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
            hasChanges: false,
          }),
        ),
      )
    }
    await core.summary
      .addHeading('ER diagram of schema changes', 3)
      .addRaw('No schema changes.')
      .write()

    return
  }
  core.setOutput('changed', 'true')

  const risks = findRisks(diff, inputs.dialect)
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
      collapse: inputs.collapse,
    })
    const svg = renderer.renderSvg(dot)
    const { width, height } = renderer.measurePng(svg)
    if (width * height > MAX_PIXELS) {
      return omit(`it would be ${width} × ${height} pixels (more than ${MAX_PIXELS}).`)
    }
    const expires = buildExpiry(inputs.retentionDays)
    const { url, failure } = await publishImage(
      octokit,
      {
        owner,
        repo,
        serverUrl: context.serverUrl,
      },
      {
        png: renderer.renderPng(svg),
        pullNumber: pr.number,
        id,
        runId: context.runId,
        runAttempt: context.runAttempt,
        expires,
      },
    )
    if (url === null) {
      return {
        image: null,
        imageFailure: failure,
        omittedReason: null,
        expires: null,
      }
    }
    core.setOutput('image-url', url)

    return {
      image: {
        url,
        width,
        height,
      },
      imageFailure: null,
      omittedReason: null,
      expires,
    }
  }
  const { image, imageFailure, omittedReason, expires } = await drawDiagram()
  if (omittedReason) {
    core.info(`The diagram was left out: ${omittedReason}`)
  }

  const marker = formatMarker({
    id,
    key: imageFailure ? null : key,
    hasChanges: true,
    expires,
  })
  const body = buildChangesBody({
    marker,
    dialect: inputs.dialect,
    patterns: inputs.include,
    diff,
    risks,
    image,
    imageFailure,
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
  imageFailure: null,
  omittedReason,
  expires: null,
})
