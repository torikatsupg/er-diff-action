import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildFingerprint, listFiles, readMigrations, selectFiles } from './files.ts'
import { listParents, runGit } from './git.ts'
import type { FileEntry } from './type.ts'

describe('selectFiles', () => {
  const all = [
    'db/2_b.sql',
    'db/10_c.sql',
    'db/10_c.down.sql',
    'db/1_a.sql',
    'db/README.md',
    'other/1.sql',
  ].map((file) => ({ path: file, sha: 'x' }))

  it('keeps the included files, drops the excluded ones and orders the rest', () => {
    const selected = selectFiles(all, {
      include: ['db/*.sql'],
      exclude: ['*.down.sql'],
    })

    expect(selected.map((file) => file.path)).toEqual(['db/1_a.sql', 'db/2_b.sql', 'db/10_c.sql'])
  })

  it('matches an exclude pattern with a slash against the whole path only', () => {
    const selected = selectFiles(all, {
      include: ['db/*.sql'],
      exclude: ['other/*.down.sql'],
    })

    expect(selected.map((file) => file.path)).toContain('db/10_c.down.sql')
  })
})

describe('selectFiles patterns', () => {
  const paths = ['db/a.sql', 'db/.hidden.sql', 'db/sub/b.sql', 'db/a.SQL', 'a.sql']
  const select = (include: string[], exclude: string[] = []) =>
    selectFiles(
      paths.map((path) => ({ path, sha: 'x' })),
      { include, exclude },
    ).map((file) => file.path)

  it('keeps * inside one directory and lets ** cross directories', () => {
    expect(select(['db/*.sql'])).toEqual(['db/a.sql'])
    expect(select(['db/**/*.sql'])).toEqual(['db/a.sql', 'db/sub/b.sql'])
  })

  it('ignores a leading ./ and /', () => {
    expect(select(['./db/*.sql'])).toEqual(['db/a.sql'])
    expect(select(['/db/*.sql'])).toEqual(['db/a.sql'])
  })

  it('reads {a,b} as alternatives and matches nothing for an unclosed {', () => {
    expect(select(['db/*.{sql,SQL}'])).toEqual(['db/a.sql', 'db/a.SQL'])
    expect(select(['db/{a,b.sql'])).toEqual([])
  })

  it('does not let * match a name that starts with a dot', () => {
    expect(select(['db/*.sql'])).not.toContain('db/.hidden.sql')
  })

  it('does not match by file name an exclude pattern whose only slash is a leading ./', () => {
    expect(select(['**/*.sql'], ['./a.sql'])).toContain('db/a.sql')
    expect(select(['**/*.sql'], ['./a.sql'])).not.toContain('a.sql')
  })

  it('matches an exclude pattern without a slash against the file name alone', () => {
    expect(select(['**/*.sql'], ['a.sql'])).not.toContain('a.sql')
    expect(select(['**/*.sql'], ['a.sql'])).not.toContain('db/a.sql')
  })

  it('finds files at any depth with a pattern that starts with **', () => {
    expect(select(['**/a.sql'])).toEqual(['a.sql', 'db/a.sql'])
    expect(select(['**/sub/*.sql'])).toEqual(['db/sub/b.sql'])
  })

  it('reads braces in a directory as alternatives', () => {
    expect(select(['{db,x}/*.sql'])).toEqual(['db/a.sql'])
    expect(select(['db/{sub,x}/*.sql'])).toEqual(['db/sub/b.sql'])
  })

  it('lets .. cancel the directory before it, even when braces form it', () => {
    expect(select(['x/../db/*.sql'])).toEqual(['db/a.sql'])
    expect(select(['x/{..,y}/db/*.sql'])).toEqual(['db/a.sql'])
    expect(select(['x/{.,y}{.,z}/db/*.sql'])).toEqual(['db/a.sql'])
    expect(select(['db/sub/../*.sql'])).toEqual(['db/a.sql'])
  })

  it('skips . segments and reads a backslash as a slash, as Node does', () => {
    expect(select(['db/./*.sql'])).toEqual(['db/a.sql'])
    expect(select(['db\\sub/*.sql'])).toEqual(['db/sub/b.sql'])
  })
})

describe('buildFingerprint', () => {
  const files = [{ path: 'a.sql', sha: '1' }]

  it('gives the same key to the same parts and another key to other parts', () => {
    expect(buildFingerprint({ files })).toMatch(/^[0-9a-f]{64}$/)
    expect(buildFingerprint({ files, n: 1 })).not.toBe(buildFingerprint({ files, n: 2 }))
    expect(buildFingerprint({ files, n: 1 })).toBe(buildFingerprint({ files, n: 1 }))
  })
})

describe('a git repository with a merge commit', () => {
  let dir = ''
  let merge = ''
  let mainTip = ''
  const git = (...args: string[]) => runGit(dir, args)

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'er-diff-git-'))
    await git('init', '-q', '-b', 'main')
    await git('config', 'user.email', 't@example.com')
    await git('config', 'user.name', 't')
    await mkdir(path.join(dir, 'db'), { recursive: true })
    await writeFile(path.join(dir, 'db', '1_a.sql'), 'A')
    await symlink('1_a.sql', path.join(dir, 'db', '3_link.sql'))
    await git('add', '.')
    await git('commit', '-qm', 'base')
    await git('checkout', '-qb', 'feature')
    await writeFile(path.join(dir, 'db', '2_b.sql'), 'B')
    await git('add', '.')
    await git('commit', '-qm', 'feature')
    await git('checkout', '-q', 'main')
    await writeFile(path.join(dir, 'other.txt'), 'o')
    await git('add', '.')
    await git('commit', '-qm', 'main moves')
    await git('merge', '-q', '--no-ff', 'feature', '-m', 'merge')
    merge = (await git('rev-parse', 'HEAD')).trim()
    mainTip = (await git('rev-parse', 'HEAD^1')).trim()
  })

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  const options = {
    include: ['db/*.sql'],
    exclude: [],
  }

  it('lists the first parent first, as the base of the comparison', async () => {
    expect(await listParents(dir, merge)).toHaveLength(2)
    expect((await listParents(dir, merge))[0]).toBe(mainTip)
    expect(await listParents(dir, mainTip)).toHaveLength(1)
  })

  it('skips symbolic links, which have no SQL of their own', async () => {
    const files = selectFiles(await listFiles(dir, mainTip), options)

    expect(files.map((file) => file.path)).toEqual(['db/1_a.sql'])
  })

  it('reads the contents of the files of the merge commit', async () => {
    const files = selectFiles(await listFiles(dir, merge), options)

    expect(await readMigrations(dir, { base: [], head: files })).toEqual({
      base: [],
      head: [
        { name: 'db/1_a.sql', sql: 'A' },
        { name: 'db/2_b.sql', sql: 'B' },
      ],
    })
  })

  it('refuses a commit that is not a full object ID, so an argument cannot be injected', async () => {
    await expect(listFiles(dir, 'HEAD; rm -rf /')).rejects.toThrow(/Not a commit SHA/)
  })
})

describe('readMigrations', () => {
  let dir = ''
  let files = [] as FileEntry[]
  const contents = {
    'db/1_lines.sql': 'CREATE TABLE a (id int);\r\n\nCREATE TABLE b (id int);\n',
    'db/2_empty.sql': '',
    'db/3_bytes.sql': Buffer.from([0xe6, 0x97, 0xa5, 0x00, 0xff, 0x0a, 0x0a, 0xe2, 0x82]),
    'db/4_header.sql': `${'0'.repeat(40)} blob 3\nabc\n`,
    'db/5_same.sql': '',
  }
  const git = (...args: string[]) => runGit(dir, args)

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'er-diff-batch-'))
    await git('init', '-q', '-b', 'main')
    await git('config', 'user.email', 't@example.com')
    await git('config', 'user.name', 't')
    await mkdir(path.join(dir, 'db'), { recursive: true })
    await Promise.all(
      Object.entries(contents).map(([file, content]) => writeFile(path.join(dir, file), content)),
    )
    await git('add', '.')
    await git('commit', '-qm', 'files')
    files = await listFiles(dir, (await git('rev-parse', 'HEAD')).trim())
  })

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('reads each blob with the same bytes and decoding as git cat-file blob', async () => {
    const read = await readMigrations(dir, { base: files.slice(1), head: files })
    const blobs = await Promise.all(files.map((file) => git('cat-file', 'blob', file.sha)))

    expect(read.head).toEqual(files.map((file, i) => ({ name: file.path, sql: blobs[i] })))
    expect(read.base).toEqual(read.head.slice(1))
    expect(read.head.map((file) => file.sql)).toEqual([
      contents['db/1_lines.sql'],
      '',
      '日\0\ufffd\n\n\ufffd',
      contents['db/4_header.sql'],
      '',
    ])
  })

  it('fails on a blob that is not in the checkout', async () => {
    const absent = { path: 'db/absent.sql', sha: 'f'.repeat(40) }

    await expect(readMigrations(dir, { base: files, head: [absent] })).rejects.toThrow(
      /could not find blob f{40}/,
    )
  })

  it('refuses a SHA that is not a full object ID, so stdin cannot name another object', async () => {
    const revision = { path: 'db/1_lines.sql', sha: 'HEAD:db/1_lines.sql' }

    await expect(readMigrations(dir, { base: [], head: [revision] })).rejects.toThrow(
      /Not a commit SHA/,
    )
  })
})
