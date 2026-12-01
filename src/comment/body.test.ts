import { describe, expect, it } from 'vitest'
import { RISK_KIND, STATUS } from '../diff/const.ts'
import type { Risk, SchemaDiff, Status, TableDiff } from '../diff/type.ts'
import { DIALECT, OTHER_KIND } from '../schema/const.ts'
import { buildChangesBody, buildConflictBody, buildErrorBody, buildNoChangesBody } from './body.ts'
import { IMAGE_KIND, SIDE, STATE } from './const.ts'
import { formatMarker, parseMarker } from './marker.ts'

const KEY = 'a'.repeat(64)
const marker = formatMarker({
  id: 'default',
  key: KEY,
  state: STATE.OK,
  expires: '2026-12-08T10:00:00Z',
})
const SHAS = {
  baseSha: 'b'.repeat(40),
  headSha: 'c'.repeat(40),
  runUrl: 'https://github.com/o/r/actions/runs/1',
}
const IMAGE_URL =
  'https://github.com/o/r/raw/er-diff-images/20261208T100000Z-pr1-default-aaaaaaaaaaaaaaaa.png'
const ARTIFACT_URL = 'https://github.com/o/r/actions/runs/1/artifacts/10'

const tableDiff = (name: string, status: Status, notes: string[]) =>
  [
    name,
    {
      name,
      status,
      columns: new Map(),
      relations: {
        removed: [],
        added: [],
        changed: [],
      },
      indexes: { removed: [], added: [] },
      notes,
    },
  ] as const satisfies readonly [string, TableDiff]

const buildDiff = (...tables: (readonly [string, TableDiff])[]) =>
  ({
    tables: new Map(tables),
    others: {
      added: [],
      removed: [],
      changed: [],
    },
    hasChanges: true,
  }) satisfies SchemaDiff

const diff = buildDiff(
  tableDiff('a', STATUS.CHANGED, ['Drops column x']),
  tableDiff('gone', STATUS.REMOVED, ['Drops table']),
  tableDiff('<img src=x>', STATUS.ADDED, ['Adds table']),
)
const risks = [
  {
    kind: RISK_KIND.COLUMN_REMOVED,
    table: 'a',
    text: 'Drops column a.x',
  },
  {
    kind: RISK_KIND.TABLE_REMOVED,
    table: 'gone',
    text: 'Drops table gone',
  },
] satisfies Risk[]

const input = {
  marker,
  dialect: DIALECT.SQLITE,
  patterns: ['db/*.sql'],
  diff,
  risks,
  image: { kind: IMAGE_KIND.EMBEDDED, url: IMAGE_URL },
  omittedReason: null,
  ...SHAS,
}

describe('buildChangesBody', () => {
  it('starts with the marker and counts the tables by status', () => {
    const body = buildChangesBody(input)

    expect(body.startsWith(marker)).toBe(true)
    expect(parseMarker(body, 'default')?.key).toBe(KEY)
    expect(body).toContain('sqlite migrations `db/*.sql`, base `bbbbbbb` → merge `ccccccc`: ')
    expect(body).toContain('1 table(s) added, 1 removed, 1 changed.')
  })

  it('lists the risks above the diagram, which is embedded without a legend or an expiry', () => {
    const body = buildChangesBody(input)
    const riskAt = body.indexOf('**Changes to review**')
    const imageAt = body.indexOf(`![ER diagram](${IMAGE_URL})\n`)

    expect(riskAt).toBeGreaterThan(0)
    expect(imageAt).toBeGreaterThan(riskAt)
    expect(body).toContain('- Drops column a.x')
    expect(body).toContain('- Drops table gone')
    expect(body).not.toMatch(/dashed red|available until/)
  })

  it('links to the artifact when the image could not be put on the branch', () => {
    const body = buildChangesBody({
      ...input,
      image: { kind: IMAGE_KIND.LINK, url: ARTIFACT_URL },
    })

    expect(body).toContain(`**[ER diagram](${ARTIFACT_URL})**\n`)
    expect(body).not.toContain('![ER diagram]')
  })

  it('escapes table names, so a name cannot inject HTML or a mention', () => {
    const body = buildChangesBody({
      ...input,
      diff: buildDiff(tableDiff('<img src=x>', STATUS.ADDED, ['Adds @team [x](y)'])),
    })

    expect(body).not.toContain('<img')
    expect(body).toContain('&lt;img src=x&gt;: Adds &#64;team \\[x\\](y)')
  })

  it('lists changes to objects the diagram does not draw', () => {
    const body = buildChangesBody({
      ...input,
      diff: {
        ...buildDiff(),
        others: {
          added: [
            {
              kind: OTHER_KIND.VIEW,
              name: 'v',
              table: null,
              definition: '',
            },
          ],
          removed: [
            {
              kind: OTHER_KIND.TRIGGER,
              name: 't',
              table: 'a',
              definition: '',
            },
          ],
          changed: [],
        },
      },
    })

    expect(body).toContain('0 table(s) added, 0 removed, 0 changed, 2 other object(s) changed.')
    expect(body).toContain('- view v added')
    expect(body).toContain('- trigger t removed')
    expect(body).toContain('All changes (2)')
  })

  it('leaves out the risk list when nothing is risky, and says why the diagram is missing', () => {
    const body = buildChangesBody({
      ...input,
      risks: [],
      image: null,
      omittedReason: 'it would have 52 tables (max-tables: 40).',
    })

    expect(body).not.toContain('Changes to review')
    expect(body).not.toContain('[ER diagram]')
    expect(body).toContain('The diagram was left out: it would have 52 tables (max-tables: 40).')
  })

  it('cuts long lists with "and N more" to stay under the limit', () => {
    const many = Array.from({ length: 5000 }, (_, i) => ({
      kind: RISK_KIND.COLUMN_REMOVED,
      table: 't',
      text: `Drops column t.column_number_${i}`,
    }))
    const body = buildChangesBody({
      ...input,
      risks: many,
      maxLength: 20000,
    })

    expect(body.length).toBeLessThanOrEqual(20000)
    expect(body).toMatch(/- and \d+ more/)
  })

  it('shows every item when they fit', () => {
    const body = buildChangesBody(input)

    expect(body).not.toMatch(/and \d+ more/)
  })
})

describe('the other bodies', () => {
  it('says there are no schema changes', () => {
    expect(buildNoChangesBody(marker)).toMatch(/No schema changes\./)
  })

  it('asks to resolve conflicts', () => {
    expect(buildConflictBody(marker)).toMatch(/Resolve conflicts to see the schema diff\./)
  })

  it('names the side and file of a failed migration and escapes the error', () => {
    const body = buildErrorBody({
      marker,
      side: SIDE.PULL_REQUEST,
      sha: 'c'.repeat(40),
      file: 'db/0`2.sql',
      error: 'near "<x>": syntax error @team',
    })

    expect(body).toContain(
      "The migrations of the pull request (`ccccccc`) could not be applied. `db/0'2.sql` failed:",
    )
    expect(body).toContain('<pre>near "&lt;x&gt;": syntax error &#64;team</pre>')
  })

  it('cuts a very long error', () => {
    const body = buildErrorBody({
      marker,
      side: SIDE.BASE,
      sha: 'c'.repeat(40),
      file: 'a.sql',
      error: 'e'.repeat(5000),
    })

    expect(body).toContain(`${'e'.repeat(4000)}...</pre>`)
  })
})
