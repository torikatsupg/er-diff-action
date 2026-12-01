const MAX_NOTES = 200;

/**
 * Escapes text for safe use inside the comment's HTML/Markdown.
 * @param {string} text
 */
export function escapeMarkdown(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/([\\`*_{}\[\]()#+\-.!|~@])/g, '\\$1')
    .replace(/[\r\n]+/g, ' ');
}

/**
 * @param {object} a
 * @param {string} a.marker
 * @param {string} a.dir
 * @param {string} a.imageUrl
 * @param {import('./diff.js').SchemaDiff} a.diff
 * @param {{total: number, omitted: number, scope: string}} a.selection
 * @param {number} a.retentionDays
 * @param {string} a.baseSha
 * @param {string} a.headSha
 * @param {string} a.runUrl
 */
export function buildChangesBody({ marker, dir, imageUrl, diff, selection, retentionDays, baseSha, headSha, runUrl }) {
  const counts = { added: 0, removed: 0, changed: 0 };
  for (const t of diff.tables.values()) counts[t.status] += 1;
  const lines = [];
  lines.push(marker);
  lines.push('### ER diagram of schema changes');
  lines.push('');
  lines.push(`Migrations in \`${escapeCode(dir || '.')}\`: ${counts.added} table(s) added, ${counts.removed} removed, ${counts.changed} changed.`);
  lines.push('');
  lines.push(
    `**[ER diagram](${imageUrl})** of base \`${baseSha.slice(0, 7)}\` → merge \`${headSha.slice(0, 7)}\`: ` +
      'removed in red, added in green, changed columns in yellow. ' +
      'A changed relationship is drawn twice: the old one dashed red, the new one green.',
  );
  lines.push('');
  const scope =
    selection.scope === 'all' ? 'all tables' : 'changed tables and the tables directly linked to them by foreign keys';
  let shown = `The diagram shows ${scope}`;
  if (selection.omitted > 0) shown += `; ${selection.omitted} of ${selection.total} tables were left out by \`max-tables\``;
  lines.push(`${shown}.`);
  lines.push('');
  lines.push('<details><summary>Changes</summary>');
  lines.push('');
  let n = 0;
  for (const t of diff.tables.values()) {
    for (const note of t.notes) {
      if (n++ >= MAX_NOTES) break;
      lines.push(`- ${escapeMarkdown(t.name)}: ${escapeMarkdown(note)}`);
    }
  }
  if (n > MAX_NOTES) lines.push(`- ... and ${n - MAX_NOTES} more`);
  lines.push('');
  lines.push('</details>');
  lines.push('');
  lines.push(
    `<sub>The image is a [workflow run](${runUrl}) artifact, kept for ${retentionDays} day(s) and visible to people who can read this repository.</sub>`,
  );
  return lines.join('\n') + '\n';
}

/** @param {string} marker */
export function buildNoChangesBody(marker) {
  return `${marker}\n### ER diagram of schema changes\n\nNo schema changes.\n`;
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
