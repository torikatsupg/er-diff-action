import { describe, expect, it } from 'vitest'
import { RISK_KIND, SIDE, STATUS } from '../diff/const.ts'
import type { Risk, SchemaDiff, Status, TableDiff } from '../diff/type.ts'
import { DIALECT, OTHER_KIND } from '../schema/const.ts'
import { buildChangesBody, buildErrorBody, buildNoChangesBody } from './body.ts'
import { IMAGE_FAILURE, STORED_DIAGRAM } from './const.ts'
import { formatMarker, parseMarker } from './marker.ts'

const KEY = 'a'.repeat(64)
const marker = formatMarker({
  id: 'default',
  key: KEY,
  hasChanges: true,
  expires: '2026-12-08T10:00:00Z',
})
const SHAS = {
  baseSha: 'b'.repeat(40),
  headSha: 'c'.repeat(40),
  runUrl: 'https://github.com/o/r/actions/runs/1',
}
const IMAGE_URL =
  'https://github.com/o/r/raw/er-diff-images/20261208T100000Z-pr1-default-aaaaaaaaaaaaaaaa.png'

const tableDiff = (name: string, status: Status, notes: string[]) =>
  [
    name,
    {
      name,
      status,
      before: null,
      after: null,
      columns: new Map(),
      relations: {
        removed: [],
        added: [],
        changed: [],
        moved: [],
      },
      indexes: {
        removed: [],
        added: [],
        changed: [],
      },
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
    object: 'a.x',
  },
  {
    kind: RISK_KIND.TABLE_REMOVED,
    table: 'gone',
    object: 'gone',
  },
] satisfies Risk[]

const input = {
  marker,
  dialect: DIALECT.SQLITE,
  patterns: ['db/*.sql'],
  diff,
  risks,
  diagram: {
    kind: STORED_DIAGRAM.STORED,
    image: {
      url: IMAGE_URL,
      width: 1600,
      height: 1200,
    },
    expires: '2026-12-12T00:00:00Z',
  },
  ...SHAS,
}

describe('buildChangesBody', () => {
  it('starts with the marker and counts the tables by status', () => {
    const body = buildChangesBody(input)

    expect(parseMarker(body, 'default')?.key).toBe(KEY)
    expect(
      body.startsWith(
        `${marker}\n### ER diagram of schema changes\n\nsqlite migrations \`db/*.sql\`, base \`bbbbbbb\` → merge \`ccccccc\`: `,
      ),
    ).toBe(true)
    expect(body).toContain('1 table(s) added, 1 removed, 1 changed.')
  })

  it('image-ref/AC-1 embeds the diagram as an image linked to its URL, on one line', () => {
    const body = buildChangesBody(input)

    expect(body.split('\n')).toContain(
      `<a href="${IMAGE_URL}"><img src="${IMAGE_URL}" alt="ER diagram" width="480" height="360"></a>`,
    )
  })

  it('image-ref/AC-3 lists the risks above the diagram, which is embedded without a legend or an expiry', () => {
    const body = buildChangesBody(input)
    const riskAt = body.indexOf('**Changes to review**')
    const imageAt = body.indexOf(`<a href="${IMAGE_URL}"><img src="${IMAGE_URL}"`)

    expect(riskAt).toBeGreaterThan(0)
    expect(imageAt).toBeGreaterThan(riskAt)
    expect(body).toContain('- Drops columns (1)\n  - a.x\n')
    expect(body).toContain('- Drops tables (1)\n  - gone\n')
    expect(body).not.toMatch(/dashed red|available until/)
  })

  it('groups the risks by kind in order of severity, with the count and the objects', () => {
    const body = buildChangesBody({
      ...input,
      risks: [
        {
          kind: RISK_KIND.UNIQUE_CHANGED,
          table: 'categories',
          object: 'categories: (organization_id, name) → (store_id, name)',
        },
        {
          kind: RISK_KIND.FOREIGN_KEY_ADDED,
          table: 'categories',
          object: 'categories(organization_id, store_id) to stores',
        },
        {
          kind: RISK_KIND.NOT_NULL_ADDED,
          table: 'categories',
          object: 'categories.store_id',
        },
        {
          kind: RISK_KIND.NOT_NULL_ADDED,
          table: 'options',
          object: 'options.store_id',
        },
        {
          kind: RISK_KIND.TABLE_RENAMED,
          table: 'employees',
          object: 'staff → employees',
        },
        {
          kind: RISK_KIND.TABLE_REMOVED,
          table: 'store_products',
          object: 'store_products',
        },
      ],
    })

    expect(body).toContain(
      [
        '**Changes to review**',
        '',
        '- Drops tables (1)',
        '  - store\\_products',
        '- Adds NOT NULL columns without a default (2)',
        '  - categories.store\\_id',
        '  - options.store\\_id',
        '- Adds foreign keys (1)',
        '  - categories(organization\\_id, store\\_id) to stores',
        '- Changes unique keys (1)',
        '  - categories: (organization\\_id, name) → (store\\_id, name)',
        '- Renames tables (1)',
        '  - staff → employees',
        '',
      ].join('\n'),
    )
  })

  it('counts each risky object once, as the risky-changes output does', () => {
    const body = buildChangesBody({
      ...input,
      risks: [
        ...risks,
        {
          kind: RISK_KIND.COLUMN_REMOVED,
          table: 'b',
          object: 'b.y',
        },
      ],
    })
    const counts = [...body.matchAll(/^- [^(\n]+ \((\d+)\)/gm)].map((m) => Number(m[1]))

    expect(counts).toEqual([1, 2])
    expect(counts.reduce((sum, n) => sum + n, 0)).toBe(risks.length + 1)
  })

  it('image-ref/AC-13 says in one line that the workflow needs contents: write', () => {
    const body = buildChangesBody({
      ...input,
      diagram: {
        kind: STORED_DIAGRAM.FAILED,
        failure: IMAGE_FAILURE.NO_PERMISSION,
      },
    })

    expect(body.split('\n')).toContain(
      'To show the diagram here, give the workflow `contents: write` permission.',
    )
    expect(body).not.toContain('<img')
    expect(body).toContain('**Changes to review**')
  })

  it('image-ref/AC-14 says in one line to re-run the workflow', () => {
    const body = buildChangesBody({
      ...input,
      diagram: {
        kind: STORED_DIAGRAM.FAILED,
        failure: IMAGE_FAILURE.ERROR,
      },
    })

    expect(body.split('\n')).toContain(
      'The diagram is missing: GitHub returned an error while storing it. Re-run the workflow.',
    )
    expect(body).not.toContain('<img')
    expect(body).toContain('**Changes to review**')
  })

  it.each([
    ['a tall diagram to the height', 1600, 1200, 480, 360],
    ['a wide diagram to the width', 4000, 500, 800, 100],
    ['a diagram as large as the box exactly', 800, 360, 800, 360],
    ['a small diagram not at all', 300, 200, 300, 200],
  ])(
    'image-ref/AC-2 scales %s, keeping its aspect ratio, and links to the full size',
    (_, width, height, w, h) => {
      const body = buildChangesBody({
        ...input,
        diagram: {
          ...input.diagram,
          image: {
            url: IMAGE_URL,
            width,
            height,
          },
        },
      })

      expect(body).toContain(
        `<a href="${IMAGE_URL}"><img src="${IMAGE_URL}" alt="ER diagram" width="${w}" height="${h}"></a>\n`,
      )
    },
  )

  it('image-ref/AC-21 escapes the image URL inside the HTML attributes', () => {
    const body = buildChangesBody({
      ...input,
      diagram: {
        ...input.diagram,
        image: {
          url: 'https://x/"><script>&',
          width: 10,
          height: 10,
        },
      },
    })

    expect(body).toContain('<a href="https://x/&quot;&gt;&lt;script&gt;&amp;">')
    expect(body).not.toContain('<script>')
  })

  it('escapes table names, so a name cannot inject HTML or a mention', () => {
    const body = buildChangesBody({
      ...input,
      diff: buildDiff(tableDiff('<img src=x>', STATUS.ADDED, ['Adds @team [x](y)'])),
    })

    expect(body).not.toContain('<img src=x>')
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
      diagram: {
        kind: STORED_DIAGRAM.OMITTED,
        reason: 'it would have 52 tables (max-tables: 40).',
      },
    })

    expect(body).not.toContain('Changes to review')
    expect(body).not.toContain('[ER diagram]')
    expect(body).toContain('The diagram was left out: it would have 52 tables (max-tables: 40).')
  })

  it('cuts long lists with "and N more" to stay under the limit', () => {
    const many = Array.from({ length: 5000 }, (_, i) => ({
      kind: RISK_KIND.COLUMN_REMOVED,
      table: 't',
      object: `t.column_number_${i}`,
    }))
    const body = buildChangesBody({
      ...input,
      risks: many,
      maxLength: 20000,
    })

    expect(body.length).toBeLessThanOrEqual(20000)
    expect(body).toMatch(
      /\n- Drops columns \(5000\)\n {2}- t.column\\_number\\_0\n(?: {2}- .*\n)* {2}- and \d+ more\n\n/,
    )
    expect(body).toMatch(/- and \d+ more\n\n<\/details>/)
  })

  it('cuts the objects of the last kinds first, and keeps every kind with its count', () => {
    const removeColumns = (count: number) =>
      Array.from({ length: count }, (_, i) => ({
        kind: RISK_KIND.COLUMN_REMOVED,
        table: 't',
        object: `t.column_number_${i}`,
      }))
    const body = buildChangesBody({
      ...input,
      risks: [
        ...removeColumns(3000),
        {
          kind: RISK_KIND.FOREIGN_KEY_ADDED,
          table: 't',
          object: 't(a) to u',
        },
        {
          kind: RISK_KIND.FOREIGN_KEY_ADDED,
          table: 't',
          object: 't(b) to v',
        },
      ],
      maxLength: 20000,
    })

    expect(body.length).toBeLessThanOrEqual(20000)
    expect(body).toMatch(
      /\n- Drops columns \(3000\)\n {2}- t.column\\_number\\_0\n(?: {2}- .*\n)* {2}- and \d+ more\n- Adds foreign keys \(2\)\n {2}- and 2 more\n\n/,
    )
  })

  it('cuts the full list before the risks', () => {
    const body = buildChangesBody({
      ...input,
      diff: buildDiff(
        ...Array.from({ length: 500 }, (_, i) =>
          tableDiff(`table_${i}`, STATUS.CHANGED, ['Drops column x']),
        ),
      ),
      maxLength: 5000,
    })

    expect(body.length).toBeLessThanOrEqual(5000)
    expect(body).toContain('- Drops tables (1)\n  - gone\n- Drops columns (1)\n  - a.x\n\n')
    expect(body.match(/- and \d+ more/g)).toHaveLength(1)
    expect(body).toMatch(/- and \d+ more\n\n<\/details>/)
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
    expect(body).toContain('<pre>near &quot;&lt;x&gt;&quot;: syntax error &#64;team</pre>')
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
