import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildChangesBody, buildConflictBody, buildErrorBody, buildNoChangesBody, escapeMarkdown, findComment, fitList } from '../src/comment.js';
import { diffSchemas } from '../src/diff.js';
import { formatMarker, parseMarker } from '../src/marker.js';
import { findRisks } from '../src/risk.js';
import { schema } from './helpers.js';

const K = 'a'.repeat(64);
const marker = formatMarker({ id: 'default', key: K, state: 'ok', expires: '2026-12-08T10:00:00Z' });
const SHA = { baseSha: 'b'.repeat(40), headSha: 'c'.repeat(40), runUrl: 'https://github.com/o/r/actions/runs/1' };

async function input(extra = {}) {
  const before = await schema('CREATE TABLE a (id INT, x TEXT); CREATE TABLE gone (id INT);');
  const after = await schema('CREATE TABLE a (id INT); CREATE TABLE "<img src=x>" (id INT);');
  const diff = diffSchemas(before, after);
  return {
    marker,
    dialect: 'sqlite',
    patterns: ['db/*.sql'],
    diff,
    risks: findRisks(before, after, diff),
    imageUrl: 'https://github.com/o/r/actions/runs/1/artifacts/10',
    omittedReason: null,
    expires: '2026-12-08T10:00:00Z',
    ...SHA,
    ...extra,
  };
}

test('lists risky changes above the link, then the expiry', async () => {
  const body = buildChangesBody(await input());
  assert.ok(body.startsWith(marker));
  assert.equal(parseMarker(body, 'default').key, K);
  const risk = body.indexOf('**Changes to review**');
  const link = body.indexOf('[ER diagram](https://github.com/o/r/actions/runs/1/artifacts/10)');
  assert.ok(risk > 0 && link > risk, 'risks come before the link');
  assert.match(body, /- Drops column a\.x/);
  assert.match(body, /- Drops table gone/);
  assert.match(body, /Image available until 2026-12-08 \(UTC\)\. After that, push again or re-run the workflow to regenerate it\./);
  assert.match(body, /1 table\(s\) added, 1 removed, 1 changed/);
  assert.ok(!body.includes('<img'));
});

test('no risk list when nothing is risky; reason when the diagram was left out', async () => {
  const before = await schema('CREATE TABLE a (id INT);');
  const after = await schema('CREATE TABLE a (id INT, note TEXT);');
  const diff = diffSchemas(before, after);
  const body = buildChangesBody({ ...(await input()), diff, risks: [], imageUrl: null, expires: null, omittedReason: 'it would have 52 tables (max-tables: 40).' });
  assert.ok(!body.includes('Changes to review'));
  assert.ok(!body.includes('[ER diagram]'));
  assert.match(body, /The diagram was left out: it would have 52 tables \(max-tables: 40\)\./);
});

test('long lists are cut with "and N more" to stay under the limit', async () => {
  const many = Array.from({ length: 5000 }, (_, i) => ({ kind: 'column removed', table: 't', text: `Drops column t.column_number_${i}` }));
  const body = buildChangesBody({ ...(await input()), risks: many, maxLength: 20000 });
  assert.ok(body.length <= 20000, `${body.length}`);
  assert.match(body, /- and \d+ more/);
  const { lines } = fitList(['a', 'b', 'c'], 1000);
  assert.deepEqual(lines, ['- a', '- b', '- c']);
  assert.deepEqual(fitList(['aaaa', 'bbbb', 'cccc'], 20).lines.at(-1), '- and 2 more');
});

test('other bodies', () => {
  assert.match(buildNoChangesBody(marker), /No schema changes\./);
  assert.match(buildConflictBody(marker), /Resolve conflicts to see the schema diff\./);
  const err = buildErrorBody({ marker, side: 'pull request', sha: 'c'.repeat(40), file: 'db/0`2.sql', error: 'near "<x>": syntax error @team' });
  assert.match(err, /The migrations of the pull request \(`ccccccc`\) could not be applied\. `db\/0'2\.sql` failed:/);
  assert.match(err, /<pre>near "&lt;x&gt;": syntax error &#64;team<\/pre>/);
});

test('escapes Markdown, HTML and mentions', () => {
  assert.equal(escapeMarkdown('<b>[x](y)</b>\n`z` @me *a*'), '&lt;b&gt;\\[x\\](y)&lt;/b&gt; \\`z\\` &#64;me \\*a\\*');
});

test('finds only bot comments carrying the marker, across pages', async () => {
  const pages = [
    Array.from({ length: 100 }, (_, i) => ({ id: i, body: i === 5 ? marker : 'hi', user: { type: i === 5 ? 'User' : 'Bot' } })),
    [{ id: 200, body: `${marker}\nx`, user: { type: 'Bot' } }],
  ];
  const calls = [];
  const octokit = { rest: { issues: { listComments: async (p) => (calls.push(p.page), { data: pages[p.page - 1] ?? [] }) } } };
  const found = await findComment(octokit, { owner: 'o', repo: 'r', issueNumber: 1 }, (b) => parseMarker(b, 'default') != null);
  assert.equal(found.id, 200, 'a person posting the marker is ignored');
  assert.deepEqual(calls, [1, 2]);
});
