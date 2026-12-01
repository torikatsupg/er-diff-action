import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { firstParent, git, normalizeDir, parseLsTree, readSqlFiles, treeSha } from '../src/git.js';

test('normalizes the migrations directory', () => {
  assert.equal(normalizeDir('./db/migrations/'), 'db/migrations');
  assert.equal(normalizeDir('.'), '');
  assert.throws(() => normalizeDir('../outside'));
});

test('parses ls-tree output with odd names', () => {
  assert.deepEqual(parseLsTree(`100644 blob ${'a'.repeat(40)}\tx y.sql\u0000040000 tree ${'b'.repeat(40)}\tsub\u0000`), [
    { mode: '100644', type: 'blob', sha: 'a'.repeat(40), name: 'x y.sql' },
    { mode: '040000', type: 'tree', sha: 'b'.repeat(40), name: 'sub' },
  ]);
});

test('reads trees and .sql files of the merge commit and its first parent', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'er-diff-git-'));
  const g = (...args) => git(dir, args);
  await g('init', '-q', '-b', 'main');
  await g('config', 'user.email', 't@example.com');
  await g('config', 'user.name', 't');
  await mkdir(path.join(dir, 'db', 'nested'), { recursive: true });
  await writeFile(path.join(dir, 'db', '002_b.sql'), 'B');
  await writeFile(path.join(dir, 'db', '001_a.sql'), 'A');
  await writeFile(path.join(dir, 'db', 'README.md'), 'x');
  await writeFile(path.join(dir, 'db', 'nested', '000.sql'), 'N');
  await symlink('001_a.sql', path.join(dir, 'db', '003_link.sql'));
  await g('add', '.');
  await g('commit', '-qm', 'base');
  await g('checkout', '-qb', 'feature');
  await writeFile(path.join(dir, 'db', '010_c.sql'), 'C');
  await g('add', '.');
  await g('commit', '-qm', 'feature');
  await g('checkout', '-q', 'main');
  await writeFile(path.join(dir, 'other.txt'), 'o');
  await g('add', '.');
  await g('commit', '-qm', 'main moves');
  await g('merge', '-q', '--no-ff', 'feature', '-m', 'merge');
  const merge = (await g('rev-parse', 'HEAD')).trim();
  const mainTip = (await g('rev-parse', 'HEAD^1')).trim();

  assert.equal(await firstParent(dir, merge), mainTip);
  const baseTree = await treeSha(dir, mainTip, 'db');
  const headTree = await treeSha(dir, merge, 'db');
  assert.notEqual(baseTree, headTree);
  assert.equal(await treeSha(dir, merge, 'missing'), null);
  assert.equal(await treeSha(dir, merge, 'other.txt'), null, 'a file is not a directory');
  assert.deepEqual(await readSqlFiles(dir, baseTree), [
    { name: '001_a.sql', sql: 'A' },
    { name: '002_b.sql', sql: 'B' },
  ]);
  assert.deepEqual((await readSqlFiles(dir, headTree)).map((f) => f.name), ['001_a.sql', '002_b.sql', '010_c.sql']);
  assert.deepEqual(await readSqlFiles(dir, null), []);
  await assert.rejects(() => treeSha(dir, 'HEAD; rm -rf /', 'db'), /Not a commit SHA/);
});
