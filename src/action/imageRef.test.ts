import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { publishImage } from './imageRef.ts'
import type { Octokit } from './type.ts'

const TARGET = {
  owner: 'o',
  repo: 'r',
  serverUrl: 'https://github.com',
}
const NOW = Date.parse('2026-12-05T00:00:00Z')
const PREFIX = 'refs/er-diff-action/'

const httpError = (status: number, message: string) => Object.assign(new Error(message), { status })

const image = (runId: number, runAttempt = 1) => ({
  png: new Uint8Array([1, 2, 3]),
  pullNumber: 3,
  id: 'sqlite',
  runId,
  runAttempt,
  expires: '2026-12-12T00:00:00Z',
})

/** An in-memory stand-in for the Git Data API: refs by full name, commits by SHA. */
const createFakeRepo = (refNames: readonly string[] = []) => {
  const refs = new Map(refNames.map((name) => [`${PREFIX}${name}`, 'old']))
  const commits = new Map<string, { tree: string; parents: string[] }>()
  let count = 0
  const nextSha = () => (++count).toString(16).padStart(40, '0')
  const git = {
    createBlob: async () => ({ data: { sha: nextSha() } }),
    createTree: async () => ({ data: { sha: nextSha() } }),
    createCommit: async ({ tree, parents }: { tree: string; parents: string[] }) => {
      const sha = nextSha()
      commits.set(sha, { tree, parents })

      return { data: { sha } }
    },
    createRef: async ({ ref, sha }: { ref: string; sha: string }) => {
      if (refs.has(ref)) {
        throw httpError(422, 'Reference already exists')
      }
      refs.set(ref, sha)
    },
    listMatchingRefs: async ({ ref }: { ref: string }) => ({
      data: [...refs.keys()]
        .filter((name) => name.startsWith(`refs/${ref}`))
        .map((name) => ({ ref: name })),
    }),
    deleteRef: async ({ ref }: { ref: string }) => {
      if (!refs.delete(`refs/${ref}`)) {
        throw httpError(422, 'Reference does not exist')
      }
    },
  }
  const paginate = async (
    method: (params: { ref: string }) => Promise<{ data: unknown[] }>,
    params: { ref: string },
  ) => (await method(params)).data

  return {
    octokit: { rest: { git }, paginate } as unknown as Octokit,
    git,
    refs,
    commits,
    names: () => [...refs.keys()].map((name) => name.slice(PREFIX.length)).sort(),
  }
}

describe('publishImage', () => {
  beforeEach(() => {
    // core.warning prints a workflow command to stdout.
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('stores the PNG as a parentless commit under its own ref and links it by commit SHA', async () => {
    const repo = createFakeRepo()

    const result = await publishImage(repo.octokit, TARGET, image(100), NOW)

    expect(repo.names()).toEqual(['20261212T000000Z-pr3-sqlite-r100-1'])
    const commit = repo.refs.get(`${PREFIX}20261212T000000Z-pr3-sqlite-r100-1`) ?? ''
    expect(repo.commits.get(commit)?.parents).toEqual([])
    expect(result).toEqual({
      url: `https://github.com/o/r/raw/${commit}/pr3-sqlite.png`,
      failure: null,
    })
  })

  it('removes expired images and earlier runs of the same comment, and keeps the rest', async () => {
    const repo = createFakeRepo([
      '20261204T000000Z-pr9-sqlite-r50-1',
      '20261210T000000Z-pr3-sqlite-r99-1',
      '20261210T000000Z-pr3-sqlite-r100-1',
      '20261210T000000Z-pr3-sqlite-r101-1',
      '20261210T000000Z-pr3-postgres-r99-1',
      '20261210T000000Z-pr4-sqlite-r99-1',
      'not-an-image',
    ])

    await publishImage(repo.octokit, TARGET, image(100, 2), NOW)

    expect(repo.names()).toEqual([
      '20261210T000000Z-pr3-postgres-r99-1',
      // A later run may already have its comment pointing here.
      '20261210T000000Z-pr3-sqlite-r101-1',
      '20261210T000000Z-pr4-sqlite-r99-1',
      '20261212T000000Z-pr3-sqlite-r100-2',
      'not-an-image',
    ])
  })

  it('ignores an image another job removed first', async () => {
    const repo = createFakeRepo([
      '20261204T000000Z-pr9-sqlite-r50-1',
      '20261204T000000Z-pr8-x-r50-1',
    ])
    const { deleteRef } = repo.git
    repo.git.deleteRef = async (params) => {
      if (params.ref.includes('pr9')) {
        throw httpError(404, 'Not Found')
      }

      return deleteRef(params)
    }

    const result = await publishImage(repo.octokit, TARGET, image(100), NOW)

    expect(result.failure).toBeNull()
    expect(repo.names()).toEqual([
      '20261204T000000Z-pr9-sqlite-r50-1',
      '20261212T000000Z-pr3-sqlite-r100-1',
    ])
  })

  it('still returns the image when old images cannot be listed', async () => {
    const repo = createFakeRepo()
    repo.git.listMatchingRefs = async () => {
      throw httpError(500, 'Server Error')
    }

    const result = await publishImage(repo.octokit, TARGET, image(100), NOW)

    expect(result.url).not.toBeNull()
  })

  it.each([
    [403, 'no-permission'],
    [404, 'no-permission'],
    [500, 'error'],
  ])(
    'reports %i from GitHub as %s, as for the read-only token of a fork',
    async (status, failure) => {
      const repo = createFakeRepo()
      repo.git.createBlob = async () => {
        throw httpError(status, 'Resource not accessible by integration')
      }

      expect(await publishImage(repo.octokit, TARGET, image(100), NOW)).toEqual({
        url: null,
        failure,
      })
      expect(repo.names()).toEqual([])
    },
  )

  it('image-ref/AC-18 refuses an id with "..", which a git ref name cannot contain', async () => {
    const repo = createFakeRepo()

    await expect(
      publishImage(repo.octokit, TARGET, { ...image(100), id: 'a..b' }, NOW),
    ).rejects.toThrow('Invalid image ref name')
    expect(repo.names()).toEqual([])
  })

  it('rethrows errors that are not HTTP errors', async () => {
    const repo = createFakeRepo()
    repo.git.createBlob = async () => {
      throw new TypeError('bug')
    }

    await expect(publishImage(repo.octokit, TARGET, image(100), NOW)).rejects.toThrow('bug')
  })
})
