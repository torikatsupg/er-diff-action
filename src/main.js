import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import * as core from '@actions/core';
import * as github from '@actions/github';
import { uploadImage } from './artifacts.js';
import { buildChangesBody, buildNoChangesBody, findComment } from './comment.js';
import { diffSchemas } from './diff.js';
import { buildDot } from './dot.js';
import { firstParent, normalizeDir, readSqlFiles, treeSha } from './git.js';
import { expiryFrom, formatMarker, isUpToDate, parseMarker } from './marker.js';
import { createRenderer } from './render.js';
import { loadSchema } from './schema.js';
import { selectTables } from './select.js';

/**
 * @param {{wasmPath: string, fontPaths: string[]}} assets  Locations of the bundled WebAssembly and fonts.
 */
export async function run(assets) {
  const { context } = github;
  if (context.eventName !== 'pull_request') {
    throw new Error(`er-diff-action runs on pull_request events (got ${context.eventName}).`);
  }
  const pr = context.payload.pull_request;
  if (!pr) throw new Error('The event has no pull_request payload.');

  const dir = normalizeDir(core.getInput('migrations-dir', { required: true }));
  const token = core.getInput('github-token', { required: true });
  const scope = parseScope(core.getInput('scope') || 'related');
  const maxTables = parsePositiveInt('max-tables', core.getInput('max-tables') || '40');
  const retentionDays = parsePositiveInt('retention-days', core.getInput('retention-days') || '7');
  const id = core.getInput('id') || 'default';
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(id)) throw new Error('id may only contain letters, digits, ".", "_" and "-".');

  const cwd = process.env.GITHUB_WORKSPACE || process.cwd();
  const { owner, repo } = context.repo;
  const repoUrl = `${context.serverUrl}/${owner}/${repo}`;
  const runUrl = `${repoUrl}/actions/runs/${context.runId}`;

  const headSha = context.sha;
  const baseSha = await firstParent(cwd, headSha);
  const trees = { baseTree: await treeSha(cwd, baseSha, dir), headTree: await treeSha(cwd, headSha, dir) };
  core.info(`Comparing ${dir || '.'} at ${baseSha} (tree ${trees.baseTree ?? 'none'}) and ${headSha} (tree ${trees.headTree ?? 'none'})`);

  const octokit = github.getOctokit(token);
  const where = { owner, repo, issueNumber: pr.number };
  const existing = await findComment(octokit, where, (body) => parseMarker(body, id) != null);
  core.setOutput('skipped', 'false');

  if (existing && isUpToDate(parseMarker(existing.body, id), trees)) {
    core.info('The migrations are the same as when the comment was last written; nothing to do.');
    core.setOutput('skipped', 'true');
    core.setOutput('changed', String(!existing.body.includes('No schema changes.')));
    core.setOutput('comment-url', existing.html_url);
    return;
  }

  let diff = null;
  let before;
  let after;
  if (trees.baseTree !== trees.headTree) {
    before = loadSchema(await readSqlFiles(cwd, trees.baseTree));
    after = loadSchema(await readSqlFiles(cwd, trees.headTree));
    diff = diffSchemas(before, after);
  }

  if (!diff || !diff.hasChanges) {
    core.info('No schema changes.');
    core.setOutput('changed', 'false');
    if (existing) {
      await writeComment(octokit, where, existing, buildNoChangesBody(formatMarker({ id, ...trees })));
    }
    await core.summary.addHeading('ER diagram of schema changes', 3).addRaw('No schema changes.').write();
    return;
  }
  core.setOutput('changed', 'true');

  const selection = selectTables(before, after, diff, { scope, maxTables });
  const renderer = await createRenderer(assets);
  const outDir = path.join(process.env.RUNNER_TEMP || cwd, `er-diff-action-${id}`);
  await mkdir(outDir, { recursive: true });
  const attempt = Number(process.env.GITHUB_RUN_ATTEMPT || '1');
  const suffix = `${id === 'default' ? '' : `-${id}`}${attempt > 1 ? `-attempt${attempt}` : ''}`;

  const urls = {};
  for (const [side, schema, title] of [
    ['before', before, `Before: base ${baseSha.slice(0, 7)}`],
    ['after', after, `After: merge ${headSha.slice(0, 7)} (PR #${pr.number})`],
  ]) {
    const dot = buildDot({ schema, diff, selected: selection.tables, side, title, omitted: selection.omitted });
    const file = path.join(outDir, `er-${side}${suffix}.png`);
    await writeFile(file, renderer.dotToPng(dot));
    urls[side] = await uploadImage({ path: file, retentionDays, rootDir: outDir, repoUrl, runId: context.runId });
    core.setOutput(`${side}-url`, urls[side]);
  }

  // Artifacts may be kept for less time if the repository's own limit is lower.
  const marker = formatMarker({ id, ...trees, expires: expiryFrom(retentionDays) });
  const body = buildChangesBody({
    marker,
    dir,
    beforeUrl: urls.before,
    afterUrl: urls.after,
    diff,
    selection: { ...selection, scope },
    retentionDays,
    baseSha,
    headSha,
    runUrl,
  });
  await core.summary.addRaw(body.replace(marker, '')).write();
  await writeComment(octokit, where, existing, body);
}

/**
 * Creates or updates the comment. A read-only token (pull requests from forks)
 * cannot comment; that is reported as a warning, and the job summary still has the links.
 */
async function writeComment(octokit, { owner, repo, issueNumber }, existing, body) {
  try {
    if (existing) {
      const { data } = await octokit.rest.issues.updateComment({ owner, repo, comment_id: existing.id, body });
      core.setOutput('comment-url', data.html_url);
    } else {
      const { data } = await octokit.rest.issues.createComment({ owner, repo, issue_number: issueNumber, body });
      core.setOutput('comment-url', data.html_url);
    }
  } catch (err) {
    if (err?.status === 403) {
      core.warning(
        'Could not write the pull request comment (403). Pull requests from forks get a read-only token; ' +
          'the diagrams are linked from the job summary instead.',
      );
      return;
    }
    throw err;
  }
}

/** @param {string} value */
function parseScope(value) {
  if (value !== 'related' && value !== 'all') throw new Error(`scope must be "related" or "all" (got "${value}").`);
  return value;
}

/**
 * @param {string} name
 * @param {string} value
 */
function parsePositiveInt(name, value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) throw new Error(`${name} must be a positive integer (got "${value}").`);
  return n;
}
