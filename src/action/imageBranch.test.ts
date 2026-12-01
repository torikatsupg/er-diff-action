import { setImmediate } from 'node:timers/promises'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { assertImageBranch, publishImage } from './imageBranch.ts'
import type { Octokit } from './type.ts'

const TARGET = {
  owner: 'o',
  repo: 'r',
  branch: 'er-diff-images',
  serverUrl: 'https://github.com',
}
const START = Date.parse('2026-12-01T00:00:00Z')

type FakeEntry = { path: string; mode: string; type: string; sha: string }
type FakeCommit = { message: string; tree: string; parents: string[]; date: string }

const httpError = (status: number, message: string) => Object.assign(new Error(message), { status })

/**
 * An in-memory stand-in for the Git Data API. Every call yields to the event loop first,
 * so jobs started together interleave the way requests to GitHub do.
 */
const createFakeRepo = (now: () => number) => {
  const trees = new Map<string, FakeEntry[]>()
  const commits = new Map<string, FakeCommit>()
  const state = { ref: null as string | null, refuseFastForward: false, count: 0 }
  const nextSha = () => (++state.count).toString(16).padStart(40, '0')
  const isAncestor = (ancestor: string, sha: string): boolean =>
    sha === ancestor ||
    (commits.get(sha)?.parents ?? []).some((parent) => isAncestor(ancestor, parent))

  const git = {
    createBlob: async () => {
      await setImmediate()

      return { data: { sha: nextSha() } }
    },
    createTree: async ({ tree }: { tree: FakeEntry[] }) => {
      await setImmediate()
      const sha = nextSha()
      trees.set(sha, tree)

      return { data: { sha } }
    },
    createCommit: async ({
      message,
      tree,
      parents,
    }: {
      message: string
      tree: string
      parents: string[]
    }) => {
      await setImmediate()
      const sha = nextSha()
      commits.set(sha, {
        message,
        tree,
        parents,
        date: new Date(now()).toISOString(),
      })

      return { data: { sha } }
    },
    getRef: async () => {
      await setImmediate()
      if (state.ref === null) {
        throw httpError(404, 'Not Found')
      }

      return { data: { object: { sha: state.ref } } }
    },
    createRef: async ({ sha }: { sha: string }) => {
      await setImmediate()
      if (state.ref !== null) {
        throw httpError(422, 'Reference already exists')
      }
      state.ref = sha
    },
    updateRef: async ({ sha, force }: { sha: string; force: boolean }) => {
      await setImmediate()
      if (state.ref === null) {
        throw httpError(422, 'Reference does not exist')
      }
      if (!force && (state.refuseFastForward || !isAncestor(state.ref, sha))) {
        throw httpError(422, 'Update is not a fast forward')
      }
      state.ref = sha
    },
    getCommit: async ({ commit_sha }: { commit_sha: string }) => {
      await setImmediate()
      const commit = commits.get(commit_sha)
      if (!commit) {
        throw httpError(404, 'Not Found')
      }

      return {
        data: {
          sha: commit_sha,
          message: commit.message,
          parents: commit.parents.map((sha) => ({ sha })),
          tree: { sha: commit.tree },
          committer: { date: commit.date },
        },
      }
    },
    getTree: async ({ tree_sha }: { tree_sha: string }) => {
      await setImmediate()

      return { data: { truncated: false, tree: trees.get(tree_sha) ?? [] } }
    },
  }

  const tip = () => {
    const commit = state.ref === null ? undefined : commits.get(state.ref)

    return commit && { ...commit, files: (trees.get(commit.tree) ?? []).map((e) => e.path) }
  }
  const commitDirectly = (message: string, files: FakeEntry[], parents: string[]) => {
    const tree = nextSha()
    trees.set(tree, files)
    const sha = nextSha()
    commits.set(sha, {
      message,
      tree,
      parents,
      date: new Date(now()).toISOString(),
    })
    state.ref = sha
  }
  /** Leaves the branch as a job that stopped after taking the lock would. */
  const lockDirectly = () => {
    const current = state.ref === null ? undefined : commits.get(state.ref)
    if (!current || state.ref === null) {
      throw new Error('Nothing to lock')
    }
    commitDirectly(current.message, trees.get(current.tree) ?? [], [state.ref])
  }

  return {
    octokit: { rest: { git } } as unknown as Octokit,
    git,
    state,
    tip,
    commitDirectly,
    lockDirectly,
  }
}

const createGate = () => {
  let resolve = () => {}
  const promise = new Promise<void>((done) => {
    resolve = done
  })

  return { promise, resolve: () => resolve() }
}

const createClock = (start: number, step = 0) => {
  const clock = {
    time: start,
    sleeps: 0,
    now: () => clock.time,
    sleep: async () => {
      clock.sleeps++
      clock.time += step
      await setImmediate()
    },
  }

  return clock
}

const image = (id: string, expires = '2026-12-08T00:00:00Z') => ({
  png: new Uint8Array([1, 2, 3]),
  pullNumber: 3,
  id,
  key: 'a'.repeat(64),
  expires,
})

describe('publishImage', () => {
  beforeEach(() => {
    // core.info and core.warning print workflow commands to stdout.
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('creates the branch as one parentless commit and returns a URL by branch name', async () => {
    const clock = createClock(START)
    const repo = createFakeRepo(clock.now)

    const url = await publishImage(repo.octokit, TARGET, image('sqlite'), clock)

    expect(url).toBe(
      'https://github.com/o/r/raw/er-diff-images/20261208T000000Z-pr3-sqlite-aaaaaaaaaaaaaaaa.png',
    )
    expect(repo.tip()).toMatchObject({
      message: 'er-diff-action images',
      parents: [],
      files: ['20261208T000000Z-pr3-sqlite-aaaaaaaaaaaaaaaa.png'],
    })
  })

  it('removes expired images, keeps the others, and still leaves one parentless commit', async () => {
    const clock = createClock(START)
    const repo = createFakeRepo(clock.now)
    await publishImage(repo.octokit, TARGET, image('old', '2026-12-02T00:00:00Z'), clock)
    await publishImage(repo.octokit, TARGET, image('kept', '2026-12-10T00:00:00Z'), clock)

    clock.time = Date.parse('2026-12-03T00:00:00Z')
    await publishImage(repo.octokit, TARGET, image('new', '2026-12-10T00:00:00Z'), clock)

    expect(repo.tip()?.parents).toEqual([])
    expect(repo.tip()?.files).toEqual([
      '20261210T000000Z-pr3-kept-aaaaaaaaaaaaaaaa.png',
      '20261210T000000Z-pr3-new-aaaaaaaaaaaaaaaa.png',
    ])
  })

  it('keeps the image of every job when several write at the same time', async () => {
    const clock = createClock(START)
    const repo = createFakeRepo(clock.now)
    const ids = ['a', 'b', 'c', 'd', 'e']

    const urls = await Promise.all(
      ids.map((id) => publishImage(repo.octokit, TARGET, image(id), clock)),
    )

    expect(urls.every((url) => url !== null)).toBe(true)
    expect(repo.tip()?.parents).toEqual([])
    expect(repo.tip()?.files.toSorted()).toEqual(
      ids.map((id) => `20261208T000000Z-pr3-${id}-aaaaaaaaaaaaaaaa.png`),
    )
  })

  it('builds again when another job moved the branch after it was read', async () => {
    const clock = createClock(START)
    const repo = createFakeRepo(clock.now)
    await publishImage(repo.octokit, TARGET, image('first'), clock)
    const { createTree } = repo.git
    const paused = createGate()
    let treeCalls = 0
    repo.git.createTree = async (params) => {
      treeCalls++
      if (treeCalls === 1) {
        await paused.promise
      }

      return createTree(params)
    }

    const slow = publishImage(repo.octokit, TARGET, image('slow'), clock)
    while (treeCalls === 0) {
      await setImmediate()
    }
    await publishImage(repo.octokit, TARGET, image('fast'), clock)
    paused.resolve()
    await slow

    expect(repo.tip()?.files.toSorted()).toEqual([
      '20261208T000000Z-pr3-fast-aaaaaaaaaaaaaaaa.png',
      '20261208T000000Z-pr3-first-aaaaaaaaaaaaaaaa.png',
      '20261208T000000Z-pr3-slow-aaaaaaaaaaaaaaaa.png',
    ])
  })

  it('does not write on top of a lock that another job is about to replace', async () => {
    const repo = createFakeRepo(() => START)
    const { updateRef } = repo.git
    const paused = createGate()
    let isHolding = false
    repo.git.updateRef = async (params) => {
      if (params.force && !isHolding) {
        isHolding = true
        await paused.promise
      }

      return updateRef(params)
    }
    const waiting = {
      ...createClock(START),
      sleep: async () => {
        paused.resolve()
        await setImmediate()
      },
    }

    // The branch does not exist yet, so this creates it without taking a lock.
    await publishImage(repo.octokit, TARGET, image('first'), createClock(START))
    const second = publishImage(repo.octokit, TARGET, image('second'), createClock(START))
    while (!isHolding) {
      await setImmediate()
    }
    await publishImage(repo.octokit, TARGET, image('third'), waiting)
    await second

    expect(repo.tip()?.parents).toEqual([])
    expect(repo.tip()?.files).toEqual([
      '20261208T000000Z-pr3-first-aaaaaaaaaaaaaaaa.png',
      '20261208T000000Z-pr3-second-aaaaaaaaaaaaaaaa.png',
      '20261208T000000Z-pr3-third-aaaaaaaaaaaaaaaa.png',
    ])
  })

  it('waits while another job holds the lock and takes over a lock older than a minute', async () => {
    const clock = createClock(START, 30_000)
    const repo = createFakeRepo(clock.now)
    await publishImage(repo.octokit, TARGET, image('first'), clock)
    repo.lockDirectly()
    clock.time += 1000

    const url = await publishImage(repo.octokit, TARGET, image('second'), clock)

    expect(url).not.toBeNull()
    // Checked at +1 s and +31 s (still locked), then taken over at +61 s.
    expect(clock.sleeps).toBe(2)
    expect(repo.tip()?.parents).toEqual([])
    expect(repo.tip()?.files).toEqual([
      '20261208T000000Z-pr3-first-aaaaaaaaaaaaaaaa.png',
      '20261208T000000Z-pr3-second-aaaaaaaaaaaaaaaa.png',
    ])
  })

  it('leaves a branch it did not make alone', async () => {
    const clock = createClock(START)
    const repo = createFakeRepo(clock.now)
    repo.commitDirectly(
      'Initial commit',
      [
        {
          path: 'README.md',
          mode: '100644',
          type: 'blob',
          sha: 'f'.repeat(40),
        },
      ],
      [],
    )
    const before = repo.state.ref

    expect(await publishImage(repo.octokit, TARGET, image('x'), clock)).toBeNull()
    expect(repo.state.ref).toBe(before)
  })

  it('returns null when the token cannot write, as for pull requests from forks', async () => {
    const clock = createClock(START)
    const repo = createFakeRepo(clock.now)
    repo.git.createBlob = async () => {
      throw httpError(403, 'Resource not accessible by integration')
    }

    expect(await publishImage(repo.octokit, TARGET, image('x'), clock)).toBeNull()
    expect(repo.state.ref).toBeNull()
  })

  it('gives up after a bounded number of collisions', async () => {
    const clock = createClock(START)
    const repo = createFakeRepo(clock.now)
    await publishImage(repo.octokit, TARGET, image('first'), clock)
    repo.state.refuseFastForward = true

    expect(await publishImage(repo.octokit, TARGET, image('second'), clock)).toBeNull()
    expect(clock.sleeps).toBe(9)
  })

  it('rethrows errors that are not HTTP errors', async () => {
    const clock = createClock(START)
    const repo = createFakeRepo(clock.now)
    repo.git.createBlob = async () => {
      throw new TypeError('bug')
    }

    await expect(publishImage(repo.octokit, TARGET, image('x'), clock)).rejects.toThrow('bug')
  })
})

describe('assertImageBranch', () => {
  it('accepts ordinary branch names', () => {
    expect(() => assertImageBranch('er-diff-images', ['main'])).not.toThrow()
    expect(() => assertImageBranch('images/er-diff_1.0', ['main'])).not.toThrow()
  })

  it('refuses the default branch, the base and HEAD, in any case', () => {
    expect(() => assertImageBranch('Main', ['main', 'develop'])).toThrow(
      'image-branch must not be main',
    )
    expect(() => assertImageBranch('develop', ['main', 'develop'])).toThrow(
      'image-branch must not be develop',
    )
    expect(() => assertImageBranch('HEAD', [])).toThrow('image-branch must not be HEAD')
  })

  it('refuses names outside refs/heads or that git would reject', () => {
    for (const name of ['refs/heads/x', '../x', 'a..b', 'x.lock', 'a/', '-x', '.x', 'a b', '']) {
      expect(() => assertImageBranch(name, []), name).toThrow('image-branch must be a branch name')
    }
    expect(() => assertImageBranch('x'.repeat(101), [])).toThrow('image-branch must be')
  })
})
