import { STATUS } from '../diff/const.ts'
import type { OtherObject } from '../schema/type.ts'
import {
  AMPERSAND,
  AT_SIGN,
  BACKTICK,
  BODY_SLACK,
  DATE_LENGTH,
  DOUBLE_QUOTE,
  GREATER_THAN,
  HEADING,
  LESS_THAN,
  LINE_BREAKS,
  MARKDOWN_SPECIAL_CHAR,
  MAX_BODY,
  MAX_ERROR_DETAIL,
  RISK_OVERHEAD,
  RISK_SHARE,
  SHORT_SHA_LENGTH,
} from './const.ts'
import type { ChangesBodyInput, ErrorBodyInput, FittedList } from './type.ts'

export const buildChangesBody = ({
  marker,
  dialect,
  patterns,
  diff,
  risks,
  imageUrl,
  omittedReason,
  expires,
  baseSha,
  headSha,
  runUrl,
  maxLength = MAX_BODY,
}: ChangesBodyInput) => {
  const tables = [...diff.tables.values()]
  const countOf = (status: string) => tables.filter((table) => table.status === status).length
  const others = diff.others.added.length + diff.others.removed.length + diff.others.changed.length

  const head = [
    marker,
    HEADING,
    '',
    `${dialect} migrations ${patterns.map((p) => `\`${escapeCode(p)}\``).join(', ')}, ` +
      `base \`${baseSha.slice(0, SHORT_SHA_LENGTH)}\` → merge \`${headSha.slice(0, SHORT_SHA_LENGTH)}\`: ` +
      `${countOf(STATUS.ADDED)} table(s) added, ${countOf(STATUS.REMOVED)} removed, ${countOf(STATUS.CHANGED)} changed` +
      (others > 0 ? `, ${others} other object(s) changed.` : '.'),
    '',
  ]
  const image = [...describeImage(imageUrl, omittedReason, expires), '']
  const tail = [
    `<sub>Made by er-diff-action in [this workflow run](${runUrl}). The image is a workflow artifact, visible to people who can read this repository.</sub>`,
  ]
  const changes = [
    ...tables.flatMap((table) =>
      table.notes.map((note) => `${escapeMarkdown(table.name)}: ${escapeMarkdown(note)}`),
    ),
    ...describeOthers(diff.others.added, STATUS.ADDED),
    ...describeOthers(diff.others.removed, STATUS.REMOVED),
    ...describeOthers(diff.others.changed, STATUS.CHANGED),
  ]

  const fixed = [...head, ...image, ...tail].join('\n').length + BODY_SLACK
  let budget = maxLength - fixed

  // The risks come first and may take most of the room; the full list gets what is left.
  const riskLines = [] as string[]
  if (risks.length > 0) {
    const fitted = fitList(
      risks.map((risk) => escapeMarkdown(risk.text)),
      Math.max(0, Math.floor(budget * RISK_SHARE)),
    )
    riskLines.push('**Changes to review**', '', ...fitted.lines, '')
    budget -= fitted.used + RISK_OVERHEAD
  }
  const changeLines = [] as string[]
  if (changes.length > 0) {
    const fitted = fitList(changes, Math.max(0, budget))
    changeLines.push(
      `<details><summary>All changes (${changes.length})</summary>`,
      '',
      ...fitted.lines,
      '',
      '</details>',
      '',
    )
  }

  return `${[...head, ...riskLines, ...image, ...changeLines, ...tail].join('\n')}\n`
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
  imageUrl: string | null,
  omittedReason: string | null,
  expires: string | null,
) => {
  if (imageUrl) {
    return [
      `**[ER diagram](${imageUrl})**: removed in red, added in green, changed columns in yellow. ` +
        'A relationship that now points at another table is drawn twice (old: dashed red, new: green); ' +
        'one that changed between the same two tables is one yellow line. What changed is written under the referencing table.',
      ...(expires
        ? [
            '',
            `Image available until ${expires.slice(0, DATE_LENGTH)} (UTC). After that, push again or re-run the workflow to regenerate it.`,
          ]
        : []),
    ]
  }

  return omittedReason ? [`The diagram was left out: ${escapeMarkdown(omittedReason)}`] : []
}

const describeOthers = (objects: readonly OtherObject[], verb: string) =>
  objects.map((object) => escapeMarkdown(`${object.kind} ${object.name} ${verb}`))

/**
 * Adds list items until the budget runs out, then "and N more". The items are
 * already escaped.
 */
const fitList = (items: readonly string[], budget: number): FittedList => {
  const lines = [] as string[]
  let used = 0
  for (const [i, item] of items.entries()) {
    const line = `- ${item}`
    const rest = items.length - i - 1
    // Keep room for the "and N more" line when more items follow.
    const reserve = rest > 0 ? `- and ${items.length} more`.length + 1 : 0
    if (used + line.length + 1 + reserve > budget) {
      const more = `- and ${items.length - i} more`
      lines.push(more)

      return { lines, used: used + more.length + 1 }
    }
    lines.push(line)
    used += line.length + 1
  }

  return { lines, used }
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

/** A path goes inside backticks, which it cannot close. */
const escapeCode = (text: string) => text.replace(BACKTICK, "'").replace(LINE_BREAKS, ' ')
