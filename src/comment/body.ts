import { STATUS } from '../diff/const.ts'
import type { OtherObject } from '../schema/type.ts'
import {
  AMPERSAND,
  AT_SIGN,
  BACKTICK,
  BODY_SLACK,
  DOUBLE_QUOTE,
  GREATER_THAN,
  HEADING,
  IMAGE_BOX,
  IMAGE_FAILURE,
  LESS_THAN,
  LINE_BREAKS,
  MARKDOWN_SPECIAL_CHAR,
  MAX_BODY,
  MAX_ERROR_DETAIL,
  NOT_FOUND,
  RISK_OVERHEAD,
  RISK_SHARE,
  SHORT_SHA_LENGTH,
} from './const.ts'
import type {
  ChangesBodyInput,
  DiagramImage,
  ErrorBodyInput,
  FittedList,
  ImageFailure,
} from './type.ts'

export const buildChangesBody = ({
  marker,
  dialect,
  patterns,
  diff,
  risks,
  image,
  imageFailure,
  omittedReason,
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
  const imageLines = [...describeImage(image, imageFailure, omittedReason), '']
  const tail = [`<sub>Made by er-diff-action in [this workflow run](${runUrl}).</sub>`]
  const changes = [
    ...tables.flatMap((table) =>
      table.notes.map((note) => `${escapeMarkdown(table.name)}: ${escapeMarkdown(note)}`),
    ),
    ...describeOthers(diff.others.added, STATUS.ADDED),
    ...describeOthers(diff.others.removed, STATUS.REMOVED),
    ...describeOthers(diff.others.changed, STATUS.CHANGED),
  ]

  const fixed = [...head, ...imageLines, ...tail].join('\n').length + BODY_SLACK
  const total = maxLength - fixed

  // The risks come first and may take most of the room; the full list gets what is left.
  const fittedRisks =
    risks.length > 0
      ? fitList(
          risks.map((risk) => escapeMarkdown(risk.text)),
          Math.max(0, Math.floor(total * RISK_SHARE)),
        )
      : null
  const riskLines = fittedRisks ? ['**Changes to review**', '', ...fittedRisks.lines, ''] : []
  const budget = fittedRisks ? total - fittedRisks.used - RISK_OVERHEAD : total
  const fittedChanges = changes.length > 0 ? fitList(changes, Math.max(0, budget)) : null
  const changeLines = fittedChanges
    ? [
        `<details><summary>All changes (${changes.length})</summary>`,
        '',
        ...fittedChanges.lines,
        '',
        '</details>',
        '',
      ]
    : []

  return `${[...head, ...riskLines, ...imageLines, ...changeLines, ...tail].join('\n')}\n`
}

export const buildNoChangesBody = (marker: string) =>
  `${marker}\n${HEADING}\n\nNo schema changes.\n`

export const buildConflictBody = (marker: string) =>
  `${marker}\n${HEADING}\n\nResolve conflicts to see the schema diff.\n`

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

const describeImage = (
  image: DiagramImage | null,
  imageFailure: ImageFailure | null,
  omittedReason: string | null,
) => {
  if (image) {
    return [embedImage(image)]
  }
  if (imageFailure) {
    return [describeImageFailure(imageFailure)]
  }

  return omittedReason ? [`The diagram was left out: ${escapeMarkdown(omittedReason)}`] : []
}

/** Shown scaled down into IMAGE_BOX; the link opens the PNG at full size. */
const embedImage = ({ url, width, height }: DiagramImage) => {
  const scale = Math.min(1, IMAGE_BOX.WIDTH / width, IMAGE_BOX.HEIGHT / height)
  const src = escapeAttribute(url)

  return `<a href="${src}"><img src="${src}" alt="ER diagram" width="${Math.max(1, Math.round(width * scale))}" height="${Math.max(1, Math.round(height * scale))}"></a>`
}

const describeImageFailure = ({ reason, branch }: ImageFailure) => {
  switch (reason) {
    case IMAGE_FAILURE.NO_PERMISSION:
      return 'To show the diagram here, give the workflow `contents: write` permission.'
    case IMAGE_FAILURE.REFUSED:
      return `The diagram is missing: GitHub refused to update the branch \`${branch}\` (branch protection or a ruleset).`
    case IMAGE_FAILURE.NOT_OURS:
      return `The diagram is missing: the branch \`${branch}\` has files this action did not write. Set another \`image-branch\`.`
    case IMAGE_FAILURE.BUSY:
      return `The diagram is missing: other jobs kept changing the branch \`${branch}\`. Re-run the workflow.`
    case IMAGE_FAILURE.ERROR:
      return 'The diagram is missing: GitHub returned an error while storing it. Re-run the workflow.'
  }
}

const describeOthers = (objects: readonly OtherObject[], verb: string) =>
  objects.map((object) => escapeMarkdown(`${object.kind} ${object.name} ${verb}`))

const lineCost = (line: string) => line.length + 1

/**
 * Adds list items until the budget runs out, then "and N more". The items are
 * already escaped.
 */
const fitList = (items: readonly string[], budget: number): FittedList => {
  const lines = items.map((item) => `- ${item}`)
  const costs = lines.map(lineCost)
  const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0)
  const cutoff = items.findIndex((_, i) => {
    const rest = items.length - i - 1
    // Keep room for the "and N more" line when more items follow.
    const reserve = rest > 0 ? lineCost(`- and ${items.length} more`) : 0

    return sum(costs.slice(0, i + 1)) + reserve > budget
  })
  if (cutoff === NOT_FOUND) {
    return { lines, used: sum(costs) }
  }
  const more = `- and ${items.length - cutoff} more`

  return {
    lines: [...lines.slice(0, cutoff), more],
    used: sum(costs.slice(0, cutoff)) + lineCost(more),
  }
}

/** Escapes text for safe use in the comment: HTML, Markdown emphasis, links, code and @-mentions. */
const escapeMarkdown = (text: string) =>
  text
    .replace(MARKDOWN_SPECIAL_CHAR, '\\$1')
    .replace(AMPERSAND, '&amp;')
    .replace(LESS_THAN, '&lt;')
    .replace(GREATER_THAN, '&gt;')
    .replace(DOUBLE_QUOTE, '&quot;')
    .replace(AT_SIGN, '&#64;')
    .replace(LINE_BREAKS, ' ')

const escapeHtml = (text: string) =>
  text
    .replace(AMPERSAND, '&amp;')
    .replace(LESS_THAN, '&lt;')
    .replace(GREATER_THAN, '&gt;')
    .replace(AT_SIGN, '&#64;')

const escapeAttribute = (text: string) => escapeHtml(text).replace(DOUBLE_QUOTE, '&quot;')

/** A path goes inside backticks, which it cannot close. */
const escapeCode = (text: string) => text.replace(BACKTICK, "'").replace(LINE_BREAKS, ' ')
