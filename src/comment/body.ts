import { STATUS } from '../diff/const.ts'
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
  STORED_DIAGRAM,
} from './const.ts'
import type {
  ChangesBodyInput,
  DiagramImage,
  ErrorBodyInput,
  ImageFailureReason,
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
  const riskItems = risks.map((risk) => escapeMarkdown(risk.text))

  // The lists are cut from the end of the body: the full list first, then the risks.
  const render = (kept: number) => {
    const riskLines =
      riskItems.length > 0 ? ['**Changes to review**', '', ...formatList(riskItems, kept), ''] : []
    const changeLines =
      changes.length > 0
        ? [
            `<details><summary>All changes (${changes.length})</summary>`,
            '',
            ...formatList(changes, kept - riskItems.length),
            '',
            '</details>',
            '',
          ]
        : []

    return `${[...head, ...riskLines, ...imageLines, ...changeLines, ...tail].join('\n')}\n`
  }

  return fitBody(render, riskItems.length + changes.length, maxLength)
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
const fitBody = (render: (kept: number) => string, count: number, maxLength: number) => {
  const full = render(count)
  if (full.length <= maxLength) {
    return full
  }

  // Each render costs the length of the body, so halve the range instead of dropping one item at a time.
  const search = (fitting: number, tooMany: number): number => {
    if (fitting + 1 >= tooMany) {
      return fitting
    }

    const middle = Math.floor((fitting + tooMany) / 2)

    return render(middle).length <= maxLength ? search(middle, tooMany) : search(fitting, middle)
  }

  return render(search(0, count))
}

/** Escapes text for safe use in the comment: HTML, Markdown emphasis, links, code and @-mentions. */
const escapeMarkdown = (text: string) =>
  escapeHtml(text.replace(MARKDOWN_SPECIAL_CHAR, '\\$1')).replace(LINE_BREAKS, ' ')

/** A path goes inside backticks, which it cannot close. */
const escapeCode = (text: string) => text.replace(BACKTICK, "'").replace(LINE_BREAKS, ' ')
