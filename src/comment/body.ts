import { RISK_KIND, STATUS } from '../diff/const.ts'
import type { Risk } from '../diff/type.ts'
import type { OtherObject } from '../schema/type.ts'
import { SHORT_SHA_LENGTH } from '../utils/const.ts'
import { escapeHtml } from '../utils/escapeHtml.ts'
import {
  BACKTICK,
  HEADING,
  IMAGE_BOX,
  IMAGE_FAILURE,
  LINE_BREAKS,
  MARKDOWN_SPECIAL_CHAR,
  MAX_BODY,
  MAX_ERROR_DETAIL,
  RISK_LABEL,
  STORED_DIAGRAM,
} from './const.ts'
import type {
  ChangesBodyInput,
  DiagramImage,
  ErrorBodyInput,
  ImageFailureReason,
  RiskGroup,
  StoredDiagram,
} from './type.ts'

export const buildChangesBody = ({
  marker,
  dialect,
  patterns,
  diff,
  risks,
  diagram,
  baseSha,
  headSha,
  runUrl,
  maxLength = MAX_BODY,
}: ChangesBodyInput) => {
  const tables = [...diff.tables.values()]
  const countTablesWith = (status: string) =>
    tables.filter((table) => table.status === status).length
  const others = diff.others.added.length + diff.others.removed.length + diff.others.changed.length

  const head = [
    marker,
    HEADING,
    '',
    `${dialect} migrations ${patterns.map((p) => `\`${escapeCode(p)}\``).join(', ')}, ` +
      `base \`${baseSha.slice(0, SHORT_SHA_LENGTH)}\` → merge \`${headSha.slice(0, SHORT_SHA_LENGTH)}\`: ` +
      `${countTablesWith(STATUS.ADDED)} table(s) added, ${countTablesWith(STATUS.REMOVED)} removed, ${countTablesWith(STATUS.CHANGED)} changed` +
      (others > 0 ? `, ${others} other object(s) changed.` : '.'),
    '',
  ]
  const imageLines = [describeDiagram(diagram), '']
  const tail = [`<sub>Made by er-diff-action in [this workflow run](${runUrl}).</sub>`]
  const changes = [
    ...tables.flatMap((table) =>
      table.notes.map((note) => `${escapeMarkdown(table.name)}: ${escapeMarkdown(note)}`),
    ),
    ...describeOthers(diff.others.added, STATUS.ADDED),
    ...describeOthers(diff.others.removed, STATUS.REMOVED),
    ...describeOthers(diff.others.changed, STATUS.CHANGED),
  ]
  const riskGroups = groupRisks(risks)

  // The shown items fill the risks first and the full list after, so the full list is cut first.
  const render = (shownItems: number) => {
    const riskLines =
      risks.length > 0
        ? ['**Changes to review**', '', ...formatRiskGroups(riskGroups, shownItems), '']
        : []
    const changeLines =
      changes.length > 0
        ? [
            `<details><summary>All changes (${changes.length})</summary>`,
            '',
            ...formatList(changes, shownItems - risks.length),
            '',
            '</details>',
            '',
          ]
        : []

    return `${[...head, ...riskLines, ...imageLines, ...changeLines, ...tail].join('\n')}\n`
  }

  return fitBody(render, risks.length + changes.length, maxLength)
}

export const buildNoChangesBody = (marker: string) =>
  `${marker}\n${HEADING}\n\nNo schema changes.\n`

export const buildErrorBody = ({ marker, side, sha, file, error }: ErrorBodyInput) => {
  const detail = error.length > MAX_ERROR_DETAIL ? `${error.slice(0, MAX_ERROR_DETAIL)}...` : error

  return (
    `${marker}\n${HEADING}\n\n` +
    `The migrations of the ${side} (\`${sha.slice(0, SHORT_SHA_LENGTH)}\`) could not be applied. ` +
    `\`${escapeCode(file)}\` failed:\n\n` +
    `<pre>${escapeHtml(detail)}</pre>\n\n` +
    'Fix the migration and push again.\n'
  )
}

const describeDiagram = (diagram: StoredDiagram) => {
  switch (diagram.kind) {
    case STORED_DIAGRAM.STORED:
      return embedImage(diagram.image)
    case STORED_DIAGRAM.FAILED:
      return describeImageFailure(diagram.failure)
    case STORED_DIAGRAM.OMITTED:
      return `The diagram was left out: ${escapeMarkdown(diagram.reason)}`
  }
}

const embedImage = ({ url, width, height }: DiagramImage) => {
  const scale = Math.min(1, IMAGE_BOX.WIDTH / width, IMAGE_BOX.HEIGHT / height)
  const src = escapeHtml(url)

  return `<a href="${src}"><img src="${src}" alt="ER diagram" width="${Math.max(1, Math.round(width * scale))}" height="${Math.max(1, Math.round(height * scale))}"></a>`
}

const describeImageFailure = (reason: ImageFailureReason) =>
  reason === IMAGE_FAILURE.NO_PERMISSION
    ? 'To show the diagram here, give the workflow `contents: write` permission.'
    : 'The diagram is missing: GitHub returned an error while storing it. Re-run the workflow.'

const describeOthers = (objects: readonly OtherObject[], verb: string) =>
  objects.map((object) => escapeMarkdown(`${object.kind} ${object.name} ${verb}`))

/** The risks by kind, in RISK_KIND's order of severity, with their objects escaped. */
const groupRisks = (risks: readonly Risk[]) =>
  Object.values(RISK_KIND).flatMap((kind) => {
    const objects = risks
      .filter((risk) => risk.kind === kind)
      .map((risk) => escapeMarkdown(risk.object))

    return objects.length === 0 ? [] : [{ label: RISK_LABEL[kind], objects }]
  })

/**
 * One line per kind with its count, and its objects nested under it. The shown objects
 * fill the kinds in order, so the last kinds lose theirs first; every kind keeps its line,
 * and a kind that lost objects ends with "and N more".
 */
const formatRiskGroups = (groups: readonly RiskGroup[], shown: number) =>
  groups.flatMap(({ label, objects }, i) => {
    const earlier = groups.slice(0, i).reduce((sum, group) => sum + group.objects.length, 0)
    const listed = objects.slice(0, Math.max(0, shown - earlier))
    const rest = objects.length - listed.length
    const items = rest > 0 ? [...listed, `and ${rest} more`] : listed

    return [`- ${label} (${objects.length})`, ...items.map((item) => `  - ${item}`)]
  })

/** The first items as a Markdown list, and "and N more" for the rest. The items are already escaped. */
const formatList = (items: readonly string[], shown: number) => {
  const lines = items.slice(0, Math.max(0, shown)).map((item) => `- ${item}`)

  return lines.length < items.length
    ? [...lines, `- and ${items.length - lines.length} more`]
    : lines
}

/**
 * Renders the body with as many list items as fit under the limit. Only the lists can grow
 * without bound, so a body that is too long even without items is returned as it is.
 */
const fitBody = (render: (shownItems: number) => string, itemCount: number, maxLength: number) => {
  const full = render(itemCount)
  if (full.length <= maxLength) {
    return full
  }

  // A render rebuilds the whole body, up to hundreds of KB, so dropping one item per render is slow.
  // Invariant: render(fitting) fits or fitting is 0; render(tooMany) does not fit.
  let fitting = 0
  let tooMany = itemCount
  while (fitting + 1 < tooMany) {
    const middle = Math.floor((fitting + tooMany) / 2)
    if (render(middle).length <= maxLength) {
      fitting = middle
    } else {
      tooMany = middle
    }
  }

  return render(fitting)
}

/** Escapes text for safe use in the comment: HTML, Markdown emphasis, links, code and @-mentions. */
const escapeMarkdown = (text: string) =>
  escapeHtml(text.replace(MARKDOWN_SPECIAL_CHAR, '\\$1')).replace(LINE_BREAKS, ' ')

/** A path goes inside backticks, which it cannot close. */
const escapeCode = (text: string) => text.replace(BACKTICK, "'").replace(LINE_BREAKS, ' ')
