import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { STATE } from '../comment/const.ts'
import { formatMarker, parseMarker } from '../comment/marker.ts'
import { always } from '../utils/function.ts'
import { findComment, writeComment } from './comment.ts'
import type { Octokit } from './type.ts'

const MARKER = formatMarker({
  id: 'default',
  key: 'a'.repeat(64),
  state: STATE.OK,
})
const WHERE = {
  owner: 'o',
  repo: 'r',
  issueNumber: 1,
}
const hasMarker = (body: string) => parseMarker(body, 'default') != null

type FakeComment = { id: number; body: string; user: { type: string } }

const fakeOctokit = (methods: object) => ({ rest: { issues: methods } }) as unknown as Octokit

describe('findComment', () => {
  it('ignores comments by people and reads on until it finds the marker', async () => {
    // A person posting the marker on page 1 must not be taken for the action's own comment.
    const pages = [
      Array.from(
        { length: 100 },
        (_, i): FakeComment => ({
          id: i,
          body: i === 5 ? MARKER : 'hi',
          user: { type: i === 5 ? 'User' : 'Bot' },
        }),
      ),
      [
        {
          id: 200,
          body: `${MARKER}\nx`,
          user: { type: 'Bot' },
        },
      ],
    ]
    const requested = [] as number[]
    const octokit = fakeOctokit({
      listComments: async (params: { page: number }) => {
        requested.push(params.page)

        return { data: pages[params.page - 1] ?? [] }
      },
    })

    const found = await findComment(octokit, WHERE, hasMarker)

    expect(found?.id).toBe(200)
    expect(requested).toEqual([1, 2])
  })

  it('stops at a short page and returns null when nothing matches', async () => {
    const requested = [] as number[]
    const octokit = fakeOctokit({
      listComments: async (params: { page: number }) => {
        requested.push(params.page)

        return {
          data: [
            {
              id: 1,
              body: 'hi',
              user: { type: 'Bot' },
            },
          ],
        }
      },
    })

    expect(await findComment(octokit, WHERE, hasMarker)).toBeNull()
    expect(requested).toEqual([1])
  })
})

describe('writeComment', () => {
  beforeEach(() => {
    // core.setOutput and core.warning print workflow commands to stdout.
    vi.spyOn(process.stdout, 'write').mockImplementation(always(true))
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('updates the existing comment and creates one when there is none', async () => {
    const octokit = fakeOctokit({
      updateComment: async (params: { comment_id: number }) => ({
        data: { html_url: `updated-${params.comment_id}` },
      }),
      createComment: async (params: { issue_number: number }) => ({
        data: { html_url: `created-${params.issue_number}` },
      }),
    })

    expect(await writeComment(octokit, WHERE, { id: 7 }, 'body')).toBe('updated-7')
    expect(await writeComment(octokit, WHERE, null, 'body')).toBe('created-1')
  })

  it('returns null for a read-only token, which fork pull requests get', async () => {
    const octokit = fakeOctokit({
      createComment: async () => {
        throw Object.assign(new Error('Resource not accessible by integration'), { status: 403 })
      },
    })

    expect(await writeComment(octokit, WHERE, null, 'body')).toBeNull()
  })

  it('rethrows any other failure', async () => {
    const octokit = fakeOctokit({
      createComment: async () => {
        throw Object.assign(new Error('server error'), { status: 500 })
      },
    })

    await expect(writeComment(octokit, WHERE, null, 'body')).rejects.toThrow('server error')
  })
})
