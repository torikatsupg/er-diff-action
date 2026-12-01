import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildChangesBody, buildNoChangesBody, escapeMarkdown, findComment } from '../src/comment.js';
import { diffSchemas } from '../src/diff.js';
import { formatMarker, parseMarker } from '../src/marker.js';
import { schema } from './helpers.js';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const marker = formatMarker({ id: 'default', baseTree: A, headTree: B });

test('changes body links both images and keeps the marker first', () => {
  const diff = diffSchemas(schema('CREATE TABLE a (id INT);'), schema('CREATE TABLE "<img src=x>" (id INT);'));
  const body = buildChangesBody({
    marker,
    dir: 'db/migrations',
    beforeUrl: 'https://github.com/o/r/actions/runs/1/artifacts/10',
    afterUrl: 'https://github.com/o/r/actions/runs/1/artifacts/11',
    diff,
    selection: { total: 2, omitted: 0, scope: 'related' },
    retentionDays: 7,
    baseSha: A,
    headSha: B,
    runUrl: 'https://github.com/o/r/actions/runs/1',
  });
  assert.ok(body.startsWith(marker));
  assert.deepEqual(parseMarker(body, 'default'), { baseTree: A, headTree: B, expires: null });
  assert.match(body, /\[Before\]\(https:\/\/github.com\/o\/r\/actions\/runs\/1\/artifacts\/10\)/);
  assert.match(body, /\[After\]\(https:\/\/github.com\/o\/r\/actions\/runs\/1\/artifacts\/11\)/);
  assert.match(body, /1 table\(s\) added, 1 removed, 0 changed/);
  assert.match(body, /7 day\(s\)/);
  assert.ok(!body.includes('<img'));
});

test('no-changes body', () => {
  const body = buildNoChangesBody(marker);
  assert.ok(body.startsWith(marker));
  assert.match(body, /No schema changes\./);
});

test('escapes Markdown and HTML', () => {
  assert.equal(escapeMarkdown('<b>[x](y)</b>\n`z`'), '&lt;b&gt;\\[x\\]\\(y\\)&lt;/b&gt; \\`z\\`');
});

test('finds only bot comments carrying the marker, across pages', async () => {
  const pages = [
    Array.from({ length: 100 }, (_, i) => ({ id: i, body: i === 5 ? marker : 'hi', user: { type: i === 5 ? 'User' : 'Bot' } })),
    [{ id: 200, body: `${marker}\nx`, user: { type: 'Bot' } }],
  ];
  const calls = [];
  const octokit = {
    rest: {
      issues: {
        listComments: async (p) => {
          calls.push(p.page);
          return { data: pages[p.page - 1] ?? [] };
        },
      },
    },
  };
  const has = (b) => parseMarker(b, 'default') != null;
  const found = await findComment(octokit, { owner: 'o', repo: 'r', issueNumber: 1 }, has);
  assert.equal(found.id, 200, 'a person posting the marker is ignored');
  assert.deepEqual(calls, [1, 2]);
});
