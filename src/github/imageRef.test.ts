import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IMAGE_FAILURE, STORED_DIAGRAM } from '../comment/const.ts'
import { DIAGRAM } from '../diagram/const.ts'
import { always } from '../utils/function.ts'
import { storeDiagram } from './imageRef.ts'
import type { Octokit, PullRequest } from './type.ts'

const NOW = new Date('2026-12-05T00:00:00Z')
const PREFIX = 'refs/er-diff-action/'

const RENDERED = {
  kind: DIAGRAM.RENDERED,
  png: new Uint8Array([1, 2, 3]),
  width: 10,
  height: 20,
}

const httpError = (status: number, message: string) => Object.assign(new Error(message), { status })

/** Stores RENDERED for pull request 3 with id "sqlite", kept for 7 days, as run `runId`. */
const store = (octokit: Octokit, runId = 100, runAttempt = 1, id = 'sqlite') =>
  storeDiagram(
    {
      owner: 'o',
      repo: 'r',
      serverUrl: 'https://github.com',
      pullNumber: 3,
      runId,
      runAttempt,
      inputs: { id, retentionDays: 7 },
      octokit,
    } as unknown as PullRequest,
    RENDERED,
    NOW,
  )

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

describe('storeDiagram', () => {
  beforeEach(() => {
    // core.warning prints a workflow command to stdout.
    vi.spyOn(process.stdout, 'write').mockImplementation(always(true))
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('image-ref/AC-4 stores the PNG as a parentless commit under its own ref', async () => {
    const repo = createFakeRepo()

    await store(repo.octokit)

    expect(repo.names()).toEqual(['20261212T000000Z-pr3-sqlite-r100-1'])
    const commit = repo.refs.get(`${PREFIX}20261212T000000Z-pr3-sqlite-r100-1`) ?? ''
    expect(repo.commits.get(commit)?.parents).toEqual([])
  })

  it('image-ref/AC-5 links the image by the SHA of its commit', async () => {
    const repo = createFakeRepo()

    const result = await store(repo.octokit)

    const commit = repo.refs.get(`${PREFIX}20261212T000000Z-pr3-sqlite-r100-1`) ?? ''
    expect(result).toEqual({
      kind: STORED_DIAGRAM.STORED,
      image: {
        url: `https://github.com/o/r/raw/${commit}/pr3-sqlite.png`,
        width: 10,
        height: 20,
      },
      expires: '2026-12-12T00:00:00Z',
    })
  })

  it('image-ref/AC-7 removes an image whose expiry has passed', async () => {
    const repo = createFakeRepo([
      '20261204T000000Z-pr9-sqlite-r50-1',
      '20261210T000000Z-pr9-sqlite-r50-1',
    ])

    await store(repo.octokit)

    expect(repo.names()).toEqual([
      '20261210T000000Z-pr9-sqlite-r50-1',
      '20261212T000000Z-pr3-sqlite-r100-1',
    ])
  })

  it('image-ref/AC-8 removes images of earlier runs of the same pull request and id', async () => {
    const repo = createFakeRepo([
      '20261210T000000Z-pr3-sqlite-r99-1',
      '20261210T000000Z-pr3-sqlite-r100-1',
    ])

    await store(repo.octokit, 100, 2)

    expect(repo.names()).toEqual(['20261212T000000Z-pr3-sqlite-r100-2'])
  })

  it('image-ref/AC-9 keeps images of later runs of the same pull request and id', async () => {
    const repo = createFakeRepo(['20261210T000000Z-pr3-sqlite-r101-1'])

    await store(repo.octokit)

    expect(repo.names()).toEqual([
      '20261210T000000Z-pr3-sqlite-r101-1',
      '20261212T000000Z-pr3-sqlite-r100-1',
    ])
  })

  it('image-ref/AC-10 keeps images of other pull requests and ids, and refs that are not images', async () => {
    const repo = createFakeRepo([
      '20261210T000000Z-pr3-postgres-r99-1',
      '20261210T000000Z-pr4-sqlite-r99-1',
      'not-an-image',
    ])

    await store(repo.octokit)

    expect(repo.names()).toEqual([
      '20261210T000000Z-pr3-postgres-r99-1',
      '20261210T000000Z-pr4-sqlite-r99-1',
      '20261212T000000Z-pr3-sqlite-r100-1',
      'not-an-image',
    ])
  })

  it('image-ref/AC-11 ignores an image another job removed first', async () => {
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

    const result = await store(repo.octokit)

    expect(result.kind).toBe(STORED_DIAGRAM.STORED)
    expect(repo.names()).toEqual([
      '20261204T000000Z-pr9-sqlite-r50-1',
      '20261212T000000Z-pr3-sqlite-r100-1',
    ])
  })

  it('image-ref/AC-12 still returns the image when old images cannot be listed', async () => {
    const repo = createFakeRepo()
    repo.git.listMatchingRefs = async () => {
      throw httpError(500, 'Server Error')
    }

    const result = await store(repo.octokit)

    expect(result.kind).toBe(STORED_DIAGRAM.STORED)
  })

  it('image-ref/AC-12 still returns the image when an old image cannot be removed', async () => {
    const repo = createFakeRepo(['20261204T000000Z-pr9-sqlite-r50-1'])
    repo.git.deleteRef = async () => {
      throw httpError(500, 'Server Error')
    }

    const result = await store(repo.octokit)

    expect(result.kind).toBe(STORED_DIAGRAM.STORED)
  })

  it.each([403, 404])(
    'image-ref/AC-13 reports %i from GitHub as no permission, as for the read-only token of a fork',
    async (status) => {
      const repo = createFakeRepo()
      repo.git.createBlob = async () => {
        throw httpError(status, 'Resource not accessible by integration')
      }

      expect(await store(repo.octokit)).toEqual({
        kind: STORED_DIAGRAM.FAILED,
        failure: IMAGE_FAILURE.NO_PERMISSION,
      })
      expect(repo.names()).toEqual([])
    },
  )

  it('image-ref/AC-14 reports any other HTTP error from GitHub as an error', async () => {
    const repo = createFakeRepo()
    repo.git.createBlob = async () => {
      throw httpError(500, 'Server Error')
    }

    expect(await store(repo.octokit)).toEqual({
      kind: STORED_DIAGRAM.FAILED,
      failure: IMAGE_FAILURE.ERROR,
    })
    expect(repo.names()).toEqual([])
  })

  it('image-ref/AC-15 warns with the reason instead of failing when the write is refused', async () => {
    const repo = createFakeRepo()
    repo.git.createBlob = async () => {
      throw httpError(403, 'Resource not accessible by integration')
    }

    await expect(store(repo.octokit)).resolves.toBeDefined()

    const output = vi.mocked(process.stdout.write).mock.calls.flat().join('')
    expect(output).toContain('::warning::The comment shows no diagram')
    expect(output).toContain('403: Resource not accessible by integration')
  })

  it('image-ref/AC-16 rethrows errors that are not HTTP errors', async () => {
    const repo = createFakeRepo()
    repo.git.createBlob = async () => {
      throw new TypeError('bug')
    }

    await expect(store(repo.octokit)).rejects.toThrow('bug')
  })

  it('image-ref/AC-18 refuses an id with "..", which a git ref name cannot contain', async () => {
    const repo = createFakeRepo()

    await expect(store(repo.octokit, 100, 1, 'a..b')).rejects.toThrow('Invalid image ref name')
    expect(repo.names()).toEqual([])
  })
})
