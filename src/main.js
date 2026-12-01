import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import * as core from '@actions/core';
import * as github from '@actions/github';
import { uploadImage } from './artifacts.js';
import { buildChangesBody, buildConflictBody, buildErrorBody, buildNoChangesBody, findComment } from './comment.js';
import { DIALECTS, loadSchema } from './dialects/index.js';
import { applyRenames, diffSchemas } from './diff.js';
import { buildDot } from './dot.js';
import { fingerprint, listFiles, readFiles, sameFiles, selectFiles } from './files.js';
import { parents } from './git.js';
import { expiryFrom, FORMAT, formatMarker, isUpToDate, parseMarker } from './marker.js';
import { MigrationError } from './model.js';
import { effectiveRenames, findRenames } from './renames.js';
import { createRenderer } from './render.js';
import { findRisks } from './risk.js';
import { selectTables } from './select.js';

/** Reads and checks the inputs. */
export function readInputs() {
  const choice = (name, allowed, fallback) => {
    const value = core.getInput(name) || fallback;
    if (!allowed.includes(value)) throw new Error(`${name} must be one of ${allowed.join(', ')} (got "${value}").`);
    return value;
  };
  const positive = (name, fallback) => {
    const value = core.getInput(name) || fallback;
    const n = Number(value);
    if (!Number.isInteger(n) || n < 1) throw new Error(`${name} must be a positive integer (got "${value}").`);
    return n;
  };
  const list = (name) =>
    core
      .getMultilineInput(name)
      .flatMap((l) => l.split(','))
      .map((s) => s.trim())
      .filter(Boolean);
  const include = list('migrations');
  if (include.length === 0) throw new Error('migrations must list at least one file pattern, e.g. db/migrations/*.sql');
  const id = core.getInput('id') || 'default';
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(id)) throw new Error('id may only contain letters, digits, ".", "_" and "-".');
  return {
    dialect: choice('dialect', Object.keys(DIALECTS), 'sqlite'),
    include,
    exclude: list('exclude'),
    order: /** @type {'numeric'|'lexical'} */ (choice('order', ['numeric', 'lexical'], 'numeric')),
    scope: /** @type {'related'|'all'} */ (choice('scope', ['related', 'all'], 'related')),
    maxTables: positive('max-tables', '40'),
    maxPixels: positive('max-pixels', '40000000'),
    retentionDays: positive('retention-days', '7'),
    edgeStyle: /** @type {'ortho'|'curved'} */ (choice('edge-style', ['ortho', 'curved'], 'ortho')),
    direction: /** @type {'vertical'|'horizontal'} */ (choice('direction', ['vertical', 'horizontal'], 'vertical')),
    collapse: choice('collapse-columns', ['true', 'false'], 'true') === 'true',
    id,
    token: core.getInput('github-token', { required: true }),
  };
}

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
  const inputs = readInputs();
  const { id } = inputs;

  const cwd = process.env.GITHUB_WORKSPACE || process.cwd();
  const { owner, repo } = context.repo;
  const repoUrl = `${context.serverUrl}/${owner}/${repo}`;
  const runUrl = `${repoUrl}/actions/runs/${context.runId}`;
  const octokit = github.getOctokit(inputs.token);
  const where = { owner, repo, issueNumber: pr.number };
  const existing = await findComment(octokit, where, (body) => parseMarker(body, id) != null);
  core.setOutput('skipped', 'false');
  core.setOutput('changed', 'false');

  const headSha = context.sha;
  const list = await parents(cwd, headSha);
  if (pr.mergeable === false || list.length === 1) {
    core.warning('The pull request has conflicts, so there is no merge commit to compare.');
    await writeComment(octokit, where, existing, buildConflictBody(formatMarker({ id, key: null, state: 'conflict' })));
    return;
  }
  if (list.length === 0) {
    throw new Error(`Could not read the parents of ${headSha}. Use actions/checkout with fetch-depth: 2.`);
  }
  const baseSha = list[0];

  const pick = async (sha) => selectFiles(await listFiles(cwd, sha), inputs);
  const baseFiles = await pick(baseSha);
  const headFiles = await pick(headSha);
  core.info(`Base ${baseSha}: ${baseFiles.length} migration file(s). Merge ${headSha}: ${headFiles.length}.`);
  const { token, ...options } = inputs;
  const key = fingerprint({ format: FORMAT, options, base: baseFiles, head: headFiles });

  if (existing && isUpToDate(parseMarker(existing.body, id), key)) {
    core.info('The comment already shows these migrations; nothing to do.');
    core.setOutput('skipped', 'true');
    core.setOutput('changed', String(!/No schema changes\./.test(existing.body)));
    core.setOutput('comment-url', existing.html_url);
    return;
  }

  const noChanges = async () => {
    core.info('No schema changes.');
    if (existing) await writeComment(octokit, where, existing, buildNoChangesBody(formatMarker({ id, key, state: 'nochange' })));
    await core.summary.addHeading('ER diagram of schema changes', 3).addRaw('No schema changes.').write();
  };
  if (sameFiles(baseFiles, headFiles)) return noChanges();

  const load = async (side, sha, files) => {
    try {
      return await loadSchema(inputs.dialect, await readFiles(cwd, files));
    } catch (err) {
      if (!(err instanceof MigrationError)) throw err;
      const body = buildErrorBody({ marker: formatMarker({ id, key, state: 'error' }), side, sha, file: err.file, error: err.detail });
      await writeComment(octokit, where, existing, body);
      await core.summary.addRaw(body).write();
      throw err;
    }
  };
  const original = await load('base', baseSha, baseFiles);
  const after = await load('pull request', headSha, headFiles);
  // Table renames are taken from ALTER TABLE ... RENAME TO in the migrations
  // the pull request adds or changes; anything else is compared by name.
  const touched = headFiles.filter((f) => !baseFiles.some((b) => b.path === f.path && b.sha === f.sha));
  const renames = effectiveRenames(findRenames(await readFiles(cwd, touched), inputs.dialect), original, after);
  const before = applyRenames(original, renames);
  const diff = diffSchemas(before, after);
  if (!diff.hasChanges) return noChanges();
  core.setOutput('changed', 'true');

  const risks = findRisks(before, after, diff);
  core.setOutput('risky-changes', String(risks.length));
  const selected = selectTables(before, after, diff, inputs.scope);

  let imageUrl = null;
  let omittedReason = null;
  let expires = null;
  if (selected.size === 0) {
    omittedReason = 'no tables changed (only objects the diagram does not draw).';
  } else if (selected.size > inputs.maxTables) {
    omittedReason = `it would have ${selected.size} tables (max-tables: ${inputs.maxTables}).`;
  } else {
    const renderer = await createRenderer(assets);
    const dot = buildDot({
      before,
      after,
      diff,
      selected,
      title: `PR #${pr.number}: base ${baseSha.slice(0, 7)} → merge ${headSha.slice(0, 7)} (${inputs.dialect})`,
      edgeStyle: inputs.edgeStyle,
      direction: inputs.direction,
      collapse: inputs.collapse,
    });
    const svg = renderer.dotToSvg(dot);
    const { width, height } = renderer.measure(svg);
    if (width * height > inputs.maxPixels) {
      omittedReason = `it would be ${width} × ${height} pixels (max-pixels: ${inputs.maxPixels}).`;
    } else {
      const outDir = path.join(process.env.RUNNER_TEMP || cwd, `er-diff-action-${id}`);
      await mkdir(outDir, { recursive: true });
      const attempt = Number(process.env.GITHUB_RUN_ATTEMPT || '1');
      const suffix = `${id === 'default' ? '' : `-${id}`}${attempt > 1 ? `-attempt${attempt}` : ''}`;
      const file = path.join(outDir, `er-diff${suffix}.png`);
      await writeFile(file, renderer.svgToPng(svg));
      imageUrl = await uploadImage({ path: file, retentionDays: inputs.retentionDays, rootDir: outDir, repoUrl, runId: context.runId });
      // The artifact may be kept for less time if the repository's own limit is lower.
      expires = expiryFrom(inputs.retentionDays);
      core.setOutput('image-url', imageUrl);
    }
  }
  if (omittedReason) core.info(`The diagram was left out: ${omittedReason}`);

  const marker = formatMarker({ id, key, state: imageUrl ? 'ok' : 'oversize', expires });
  const body = buildChangesBody({
    marker,
    dialect: inputs.dialect,
    patterns: inputs.include,
    diff,
    risks,
    imageUrl,
    omittedReason,
    expires,
    baseSha,
    headSha,
    runUrl,
  });
  await core.summary.addRaw(body.replace(marker, '')).write();
  await writeComment(octokit, where, existing, body);
}

/**
 * Creates or updates the comment. A read-only token (pull requests from forks)
 * cannot comment; that is reported as a warning, and the job summary still has the link.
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
          'the result is in the job summary instead.',
      );
      return;
    }
    throw err;
  }
}
