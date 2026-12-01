import * as core from '@actions/core'
import { buildChangesBody, buildErrorBody, buildNoChangesBody } from '../comment/body.ts'
import { STORED_DIAGRAM } from '../comment/const.ts'
import { formatMarker } from '../comment/marker.ts'
import type { StoredDiagram } from '../comment/type.ts'
import { SIDE } from '../diff/const.ts'
import type { Comparison, MigrationFailure } from '../diff/type.ts'
import type { Migrations } from '../git/type.ts'
import { writeComment } from './comment.ts'
import { OUTPUT } from './const.ts'
import type { OwnComment, PullRequest } from './type.ts'

/** What a run that fails before it publishes a result reports. */
export const setDefaultOutputs = () => {
  core.setOutput(OUTPUT.SKIPPED, 'false')
  core.setOutput(OUTPUT.CHANGED, 'false')
}

export const publishSkipped = (comment: OwnComment) => {
  core.info('The comment already shows these migrations; nothing to do.')
  core.setOutput(OUTPUT.SKIPPED, 'true')
  core.setOutput(OUTPUT.CHANGED, String(comment.marker.hasChanges))
  core.setOutput(OUTPUT.COMMENT_URL, comment.url)
}

export const publishFailure = async (
  pr: PullRequest,
  comment: OwnComment | null,
  migrations: Migrations,
  { side, error }: MigrationFailure,
) => {
  const body = buildErrorBody({
    marker: formatMarker({
      id: pr.inputs.id,
      key: null,
      hasChanges: false,
    }),
    side,
    sha: side === SIDE.BASE ? migrations.baseSha : pr.mergeSha,
    file: error.file,
    error: error.detail,
  })
  await postComment(pr, comment, body)
  await core.summary.addRaw(body).write()
}

export const publishNoChanges = async (
  pr: PullRequest,
  comment: OwnComment | null,
  migrations: Migrations,
) => {
  core.info('No schema changes.')
  // Only an earlier comment is replaced; a pull request without schema changes gets none.
  if (comment) {
    const marker = formatMarker({
      id: pr.inputs.id,
      key: migrations.key,
      hasChanges: false,
    })
    await postComment(pr, comment, buildNoChangesBody(marker))
  }

  await core.summary
    .addHeading('ER diagram of schema changes', 3)
    .addRaw('No schema changes.')
    .write()
}

export const publishChanges = async (
  pr: PullRequest,
  comment: OwnComment | null,
  migrations: Migrations,
  { diff, risks }: Comparison,
  diagram: StoredDiagram,
) => {
  core.setOutput(OUTPUT.CHANGED, 'true')
  core.setOutput(OUTPUT.RISKY_CHANGES, String(risks.length))
  const marker = formatMarker({
    id: pr.inputs.id,
    hasChanges: true,
    ...reportDiagram(diagram, migrations.key),
  })
  const body = buildChangesBody({
    marker,
    dialect: pr.inputs.dialect,
    patterns: pr.inputs.include,
    diff,
    risks,
    diagram,
    baseSha: migrations.baseSha,
    headSha: pr.mergeSha,
    runUrl: pr.runUrl,
  })
  await core.summary.addRaw(body.replace(marker, '')).write()
  await postComment(pr, comment, body)
}

/**
 * Reports the diagram (the image-url output, or why it is missing in the log) and returns
 * the key and expiry the marker gets for it.
 */
const reportDiagram = (diagram: StoredDiagram, key: string) => {
  switch (diagram.kind) {
    case STORED_DIAGRAM.STORED:
      core.setOutput(OUTPUT.IMAGE_URL, diagram.image.url)

      return {
        key,
        expires: diagram.expires,
      }
    case STORED_DIAGRAM.FAILED:
      // A comment without its image has no key, so the next run draws it again.
      return { key: null }
    case STORED_DIAGRAM.OMITTED:
      core.info(`The diagram was left out: ${diagram.reason}`)

      return { key }
  }
}

const postComment = async (pr: PullRequest, comment: OwnComment | null, body: string) => {
  const url = await writeComment(pr.octokit, pr, comment, body)
  if (url !== null) {
    core.setOutput(OUTPUT.COMMENT_URL, url)
  }
}
