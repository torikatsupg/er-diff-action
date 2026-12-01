import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { compareNumeric, fingerprint, globToRegExp, listFiles, orderFiles, readFiles, sameFiles, selectFiles } from '../src/files.js';
import { git, parents } from '../src/git.js';

test('glob patterns', () => {
  const m = (p, s) => globToRegExp(p).test(s);
  assert.ok(m('db/migrations/*.sql', 'db/migrations/001_a.sql'));
  assert.ok(!m('db/migrations/*.sql', 'db/migrations/sub/001_a.sql'));
  assert.ok(m('db/**/*.sql', 'db/migrations/sub/001_a.sql'));
  assert.ok(m('db/**/*.sql', 'db/001_a.sql'));
  assert.ok(m('./db/V?__*.sql', 'db/V1__init.sql'));
  assert.ok(m('db/*.{sql,SQL}', 'db/a.SQL'));
  assert.ok(m('db/[0-9]*.sql', 'db/1.sql'));
  assert.ok(!m('db/[0-9]*.sql', 'db/a.sql'));
  assert.ok(!m('db/a.sql', 'db/aXsql'), 'dots are literal');
  assert.throws(() => globToRegExp('db/{a,b.sql'));
});

test('numeric order compares numbers in names as numbers', () => {
  const names = ['10_c.sql', '2_b.sql', '1_a.sql', 'V2__x.sql', 'V10__y.sql', 'V2__a.sql'];
  assert.equal(compareNumeric('2_b.sql', '10_c.sql'), -1);
  assert.equal(compareNumeric('V10__y.sql', 'V2__x.sql'), 1);
  assert.equal(compareNumeric('1.sql', '1.sql'), 0);
  assert.deepEqual(orderFiles(names.map((p) => ({ path: `db/${p}` })), 'numeric').map((f) => f.path), [
    'db/1_a.sql', 'db/2_b.sql', 'db/10_c.sql', 'db/V2__a.sql', 'db/V2__x.sql', 'db/V10__y.sql',
  ]);
  assert.deepEqual(orderFiles(names.map((p) => ({ path: p })), 'lexical').map((f) => f.path), [
    '10_c.sql', '1_a.sql', '2_b.sql', 'V10__y.sql', 'V2__a.sql', 'V2__x.sql',
  ]);
});

test('selects, excludes and orders files', () => {
  const all = ['db/2_b.sql', 'db/10_c.sql', 'db/10_c.down.sql', 'db/1_a.sql', 'db/README.md', 'other/1.sql'].map((p) => ({ path: p, sha: 'x' }));
  assert.deepEqual(selectFiles(all, { include: ['db/*.sql'], exclude: ['*.down.sql'], order: 'numeric' }).map((f) => f.path), [
    'db/1_a.sql', 'db/2_b.sql', 'db/10_c.sql',
  ]);
});

test('fingerprints and file list comparison', () => {
  const a = [{ path: 'a.sql', sha: '1' }];
  assert.equal(sameFiles(a, [{ path: 'a.sql', sha: '1' }]), true);
  assert.equal(sameFiles(a, [{ path: 'a.sql', sha: '2' }]), false);
  assert.match(fingerprint({ a }), /^[0-9a-f]{64}$/);
  assert.notEqual(fingerprint({ a, x: 1 }), fingerprint({ a, x: 2 }));
});

test('reads files of the merge commit and its first parent from git', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'er-diff-git-'));
  const g = (...args) => git(dir, args);
  await g('init', '-q', '-b', 'main');
  await g('config', 'user.email', 't@example.com');
  await g('config', 'user.name', 't');
  await mkdir(path.join(dir, 'db'), { recursive: true });
  await writeFile(path.join(dir, 'db', '1_a.sql'), 'A');
  await symlink('1_a.sql', path.join(dir, 'db', '3_link.sql'));
  await g('add', '.');
  await g('commit', '-qm', 'base');
  await g('checkout', '-qb', 'feature');
  await writeFile(path.join(dir, 'db', '2_b.sql'), 'B');
  await g('add', '.');
  await g('commit', '-qm', 'feature');
  await g('checkout', '-q', 'main');
  await writeFile(path.join(dir, 'other.txt'), 'o');
  await g('add', '.');
  await g('commit', '-qm', 'main moves');
  await g('merge', '-q', '--no-ff', 'feature', '-m', 'merge');
  const merge = (await g('rev-parse', 'HEAD')).trim();
  const mainTip = (await g('rev-parse', 'HEAD^1')).trim();

  const ps = await parents(dir, merge);
  assert.equal(ps.length, 2);
  assert.equal(ps[0], mainTip);
  const options = { include: ['db/*.sql'], exclude: [], order: 'numeric' };
  const baseFiles = selectFiles(await listFiles(dir, mainTip), options);
  const headFiles = selectFiles(await listFiles(dir, merge), options);
  assert.deepEqual(baseFiles.map((f) => f.path), ['db/1_a.sql'], 'symlinks are skipped');
  assert.deepEqual(await readFiles(dir, headFiles), [
    { name: 'db/1_a.sql', sql: 'A' },
    { name: 'db/2_b.sql', sql: 'B' },
  ]);
  assert.equal((await parents(dir, mainTip)).length, 1);
  await assert.rejects(() => listFiles(dir, 'HEAD; rm -rf /'), /Not a commit SHA/);
});
