/** GitHub rejects comments over 65,536 characters; stay well below. */
export const MAX_BODY = 60000;
const HEADING = '### ER diagram of schema changes';

/**
 * Escapes text for safe use in the comment: HTML, Markdown emphasis, links,
 * code and @-mentions.
 * @param {string} text
 */
export function escapeMarkdown(text) {
  return String(text)
    .replace(/([\\`*_[\]#|~])/g, '\\$1')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/@/g, '&#64;')
    .replace(/[\r\n]+/g, ' ');
}

/**
 * Adds list items until the budget runs out, then "and N more".
 * @param {string[]} items  Already escaped.
 * @param {number} budget   Characters available.
 * @returns {{lines: string[], used: number}}
 */
export function fitList(items, budget) {
  const lines = [];
  let used = 0;
  for (let i = 0; i < items.length; i++) {
    const line = `- ${items[i]}`;
    const rest = items.length - i - 1;
    const reserve = rest > 0 ? `- and ${items.length} more`.length + 1 : 0;
    if (used + line.length + 1 + reserve > budget) {
      const more = `- and ${items.length - i} more`;
      lines.push(more);
      used += more.length + 1;
      return { lines, used };
    }
    lines.push(line);
    used += line.length + 1;
  }
  return { lines, used };
}

/**
 * @param {object} a
 * @param {string} a.marker
 * @param {string} a.dialect
 * @param {string[]} a.patterns
 * @param {import('./diff.js').SchemaDiff} a.diff
 * @param {import('./risk.js').Risk[]} a.risks
 * @param {string|null} a.imageUrl       Null when the diagram was left out.
 * @param {string|null} a.omittedReason  Why the diagram was left out.
 * @param {string|null} a.expires        When the image expires (ISO 8601).
 * @param {string} a.baseSha
 * @param {string} a.headSha
 * @param {string} a.runUrl
 * @param {number} [a.maxLength]
 */
export function buildChangesBody({ marker, dialect, patterns, diff, risks, imageUrl, omittedReason, expires, baseSha, headSha, runUrl, maxLength = MAX_BODY }) {
  const counts = { added: 0, removed: 0, changed: 0 };
  for (const t of diff.tables.values()) counts[t.status] += 1;
  const others = diff.others.added.length + diff.others.removed.length + diff.others.changed.length;

  const head = [];
  head.push(marker, HEADING, '');
  head.push(
    `${dialect} migrations ${patterns.map((p) => `\`${escapeCode(p)}\``).join(', ')}, base \`${baseSha.slice(0, 7)}\` → merge \`${headSha.slice(0, 7)}\`: ` +
      `${counts.added} table(s) added, ${counts.removed} removed, ${counts.changed} changed` +
      (others ? `, ${others} other object(s) changed.` : '.'),
  );
  head.push('');

  const image = [];
  if (imageUrl) {
    image.push(
      `**[ER diagram](${imageUrl})**: removed in red, added in green, changed columns in yellow. ` +
        'A relationship that now points at another table is drawn twice (old: dashed red, new: green); ' +
        'one that changed between the same two tables is one yellow line. What changed is written under the referencing table.',
    );
    if (expires) {
      image.push('');
      image.push(`Image available until ${expires.slice(0, 10)} (UTC). After that, push again or re-run the workflow to regenerate it.`);
    }
  } else if (omittedReason) {
    image.push(`The diagram was left out: ${escapeMarkdown(omittedReason)}`);
  }
  image.push('');

  const tail = [
    `<sub>Made by er-diff-action in [this workflow run](${runUrl}). The image is a workflow artifact, visible to people who can read this repository.</sub>`,
  ];

  const changes = [];
  for (const t of diff.tables.values()) {
    for (const note of t.notes) changes.push(`${escapeMarkdown(t.name)}: ${escapeMarkdown(note)}`);
  }
  for (const [what, list] of [['added', diff.others.added], ['removed', diff.others.removed], ['changed', diff.others.changed]]) {
    for (const o of list) changes.push(escapeMarkdown(`${o.kind} ${o.name} ${what}`));
  }

  const fixed = [...head, ...image, ...tail].join('\n').length + 200;
  let budget = maxLength - fixed;

  const riskLines = [];
  if (risks.length > 0) {
    const fitted = fitList(
      risks.map((r) => escapeMarkdown(r.text)),
      Math.max(0, Math.floor(budget * 0.6)),
    );
    riskLines.push('**Changes to review**', '', ...fitted.lines, '');
    budget -= fitted.used + 30;
  }
  const changeLines = [];
  if (changes.length > 0) {
    const fitted = fitList(changes, Math.max(0, budget));
    changeLines.push(`<details><summary>All changes (${changes.length})</summary>`, '', ...fitted.lines, '', '</details>', '');
  }
  return [...head, ...riskLines, ...image, ...changeLines, ...tail].join('\n') + '\n';
}

/** @param {string} marker */
export function buildNoChangesBody(marker) {
  return `${marker}\n${HEADING}\n\nNo schema changes.\n`;
}

/** @param {string} marker */
export function buildConflictBody(marker) {
  return `${marker}\n${HEADING}\n\nResolve conflicts to see the schema diff.\n`;
}

/**
 * @param {object} a
 * @param {string} a.marker
 * @param {'base'|'pull request'} a.side
 * @param {string} a.sha
 * @param {string} a.file
 * @param {string} a.error
 */
export function buildErrorBody({ marker, side, sha, file, error }) {
  const detail = error.length > 4000 ? `${error.slice(0, 4000)}...` : error;
  return (
    `${marker}\n${HEADING}\n\n` +
    `The migrations of the ${side} (\`${sha.slice(0, 7)}\`) could not be applied. ` +
    `\`${escapeCode(file)}\` failed:\n\n` +
    `<pre>${escapeHtml(detail)}</pre>\n\n` +
    'Fix the migration and push again.\n'
  );
}

/** @param {string} text */
function escapeHtml(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/@/g, '&#64;');
}

/** @param {string} text */
function escapeCode(text) {
  return String(text).replace(/`/g, "'").replace(/[\r\n]+/g, ' ');
}

/**
 * Finds this action's comment: one written by a bot that carries the marker with this id.
 * Comments by people are ignored, so nobody can plant a marker to suppress the diagram.
 *
 * @param {any} octokit  An Octokit from @actions/github.
 * @param {{owner: string, repo: string, issueNumber: number}} where
 * @param {(body: string) => boolean} hasMarker
 */
export async function findComment(octokit, { owner, repo, issueNumber }, hasMarker) {
  for (let page = 1; ; page++) {
    const { data } = await octokit.rest.issues.listComments({ owner, repo, issue_number: issueNumber, per_page: 100, page });
    const found = data.find((c) => c.user?.type === 'Bot' && hasMarker(c.body ?? ''));
    if (found) return found;
    if (data.length < 100) return null;
  }
}
