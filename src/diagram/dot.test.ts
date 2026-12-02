import { createRequire } from 'node:module'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { compareMigrations } from '../diff/compare.ts'
import { COMPARISON } from '../diff/const.ts'
import { diffSchemas } from '../diff/diff.ts'
import type { SchemaDiff } from '../diff/type.ts'
import { DIALECT } from '../schema/const.ts'
import { loadSchema } from '../schema/load.ts'
import type { Schema } from '../schema/type.ts'
import { identity } from '../utils/function.ts'
import { BORDER, COLORS, KEY_CHANGE_TEXT, MUTED, TEXT } from './const.ts'
import { buildDot } from './dot.ts'
import { createRenderer } from './render.ts'

const loadSqlite = (...sql: string[]) =>
  loadSchema(
    DIALECT.SQLITE,
    sql.map((text, i) => ({ name: `${String(i).padStart(3, '0')}.sql`, sql: text })),
  )

const ALL = new Set(['authors', 'books', 'gone', 'fresh', 'publishers', 'imprints', 'wide'])

const WIDE_COLUMNS = Array.from({ length: 12 }, (_, i) => `c${i} TEXT`).join(', ')

const wideTable = (extra: string) =>
  `CREATE TABLE wide (id INTEGER PRIMARY KEY, ${WIDE_COLUMNS}${extra});`

const createTestRenderer = () =>
  createRenderer({
    wasmPath: path.join(
      path.dirname(createRequire(import.meta.url).resolve('@resvg/resvg-wasm')),
      'index_bg.wasm',
    ),
    fontPaths: [
      path.resolve(import.meta.dirname, '../../fonts/LiberationSans-Regular.ttf'),
      path.resolve(import.meta.dirname, '../../fonts/LiberationSans-Bold.ttf'),
    ],
  })

let before: Schema
let after: Schema
let diff: SchemaDiff
let dot: string

const draw = (options: Partial<Parameters<typeof buildDot>[0]> = {}) =>
  buildDot({
    before,
    after,
    diff,
    selected: ALL,
    title: 'T',
    collapse: true,
    ...options,
  })

beforeAll(async () => {
  before = await loadSqlite(`
    CREATE TABLE authors (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE publishers (id INTEGER PRIMARY KEY);
    CREATE TABLE books (id INTEGER PRIMARY KEY, price INTEGER, old_col TEXT, title TEXT,
      author_id INTEGER NOT NULL REFERENCES authors, pub_id INT REFERENCES publishers);
    CREATE INDEX books_title ON books (title);
    CREATE TABLE gone (id INTEGER PRIMARY KEY, book_id INT REFERENCES books);
    ${wideTable('')}`)
  after = await loadSqlite(`
    CREATE TABLE authors (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE publishers (id INTEGER PRIMARY KEY);
    CREATE TABLE imprints (id INTEGER PRIMARY KEY);
    CREATE TABLE books (id INTEGER PRIMARY KEY, price TEXT NOT NULL DEFAULT 0, title TEXT, new_col TEXT,
      author_id INTEGER NOT NULL REFERENCES authors ON DELETE CASCADE, pub_id INT REFERENCES imprints);
    CREATE TABLE fresh (id INTEGER PRIMARY KEY, book_id INT NOT NULL UNIQUE REFERENCES books);
    ${wideTable(', c99 INT')}`)
  diff = diffSchemas(before, after)
  dot = draw()
})

/** The line of a table's node: its label is on one line. */
const findNodeLine = (text: string, table: string) => {
  const found = text
    .split('\n')
    .find((line) => new RegExp(`<B>([-+] )?${table}\\s*</B>`).test(line))
  if (!found) {
    throw new Error(`no node for table ${table}`)
  }

  return found
}

/** The HTML of one table node, split into rows; the first is the header. */
const listRows = (text: string, table: string) => findNodeLine(text, table).split('<TR>').slice(1)

const findRow = (text: string, table: string, column: string) => {
  const found = listRows(text, table).find(
    (row) => row.includes(`>${column}<`) || row.includes(`>${column} <`),
  )
  if (!found) {
    throw new Error(`no row for ${table}.${column}`)
  }

  return found
}

/**
 * The text of a row's key marker cell, the second cell. A lost marker reads "-FK"
 * and a gained one "+FK"; each sign must be drawn in its dark red or green.
 */
const findKeyCell = (row: string) => {
  const cell = row.split('<TD')[2] ?? ''
  const text = cell
    .replace(/<[^>]*>/g, '')
    .replace(/^[^>]*>/, '')
    .trim()
  const countColored = (color: string, sign: string) =>
    cell.split(`<FONT COLOR="${color}">${sign}`).length - 1
  const lost = countColored(KEY_CHANGE_TEXT.removed, '-')
  const gained = countColored(KEY_CHANGE_TEXT.added, '+')

  expect(cell.split(KEY_CHANGE_TEXT.removed).length - 1).toBe(lost)
  expect(cell.split(KEY_CHANGE_TEXT.added).length - 1).toBe(gained)
  expect([...text.matchAll(/[-+]/g)]).toHaveLength(lost + gained)

  return text
}

const findNodeId = (text: string, table: string) =>
  findNodeLine(text, table).trim().split(' ')[0] ?? ''

const listEdges = (text: string) => text.split('\n').filter((line) => line.includes(' -> '))

describe('buildDot', () => {
  it('draws the columns of both versions, keeping removed columns where they were', () => {
    const columns = ['id', 'price', 'old_col', 'title', 'new_col', 'author_id', 'pub_id']
    const rows = listRows(dot, 'books')
    const places = columns.map((column) =>
      rows.findIndex((row) => row.includes(`>${column}<`) || row.includes(`>${column} <`)),
    )

    // Row 0 is the header. old_col stays between price and title, where it was.
    expect(places).toEqual([1, 2, 3, 4, 5, 6, 7])
  })

  it('draws removed in red and added in green, with table headers in the same colour', () => {
    expect(dot).toMatch(
      new RegExp(
        `BGCOLOR="${COLORS.removed.fill}" ALIGN="CENTER"><FONT COLOR="[^"]+"><B>- gone</B>`,
      ),
    )
    expect(dot).toMatch(
      new RegExp(
        `BGCOLOR="${COLORS.added.fill}" ALIGN="CENTER"><FONT COLOR="[^"]+"><B>\\+ fresh</B>`,
      ),
    )
    expect(findRow(dot, 'books', 'old_col')).toContain(COLORS.removed.fill)
    expect(findRow(dot, 'books', 'new_col')).toContain(COLORS.added.fill)
  })

  it('draws changed columns in amber with old → new, and "?" for NULL', () => {
    const price = findRow(dot, 'books', 'price')

    expect(price).toContain(COLORS.changed.fill)
    expect(price).toContain('INTEGER → TEXT<B>')
    expect(price).toContain('DEFAULT — → 0')
    expect(findRow(dot, 'books', 'title')).toContain('TEXT?')
    expect(findRow(dot, 'books', 'author_id')).toContain('>INTEGER<')
  })

  describe('nullability in the type cell', () => {
    const drawTypes = async (beforeColumns: string, afterColumns: string) => {
      const old = await loadSqlite(`CREATE TABLE t (id INTEGER PRIMARY KEY, ${beforeColumns});`)
      const next = await loadSqlite(`CREATE TABLE t (id INTEGER PRIMARY KEY, ${afterColumns});`)

      return buildDot({
        before: old,
        after: next,
        diff: diffSchemas(old, next),
        selected: new Set(['t']),
        title: 'T',
        collapse: false,
      })
    }
    const REQUIRED = `<B><FONT COLOR="${KEY_CHANGE_TEXT.removed}">?</FONT></B>`
    const NULLABLE = `<B><FONT COLOR="${KEY_CHANGE_TEXT.added}">?</FONT></B>`

    it('marks a column that became NOT NULL with a red "?" and one that became nullable with a green "?"', async () => {
      const text = await drawTypes('a TEXT, b TEXT NOT NULL', 'a TEXT NOT NULL, b TEXT')

      expect(findRow(text, 't', 'a')).toContain(`>TEXT${REQUIRED}<`)
      expect(findRow(text, 't', 'b')).toContain(`>TEXT${NULLABLE}<`)
    })

    it('puts the "?" after old → new when the type changed too, and keeps old → new alone otherwise', async () => {
      const text = await drawTypes(
        'a INTEGER, b INTEGER NOT NULL, c INTEGER NOT NULL, d INTEGER',
        'a TEXT NOT NULL, b TEXT, c NUMERIC(10, 2) NOT NULL, d TEXT',
      )

      // The arrow is not ASCII, so the room for it comes after the mark.
      expect(findRow(text, 't', 'a')).toContain(`>INTEGER → TEXT${REQUIRED} <`)
      expect(findRow(text, 't', 'b')).toContain(`>INTEGER → TEXT${NULLABLE} <`)
      expect(findRow(text, 't', 'c')).toContain('>INTEGER → NUMERIC(10, 2) <')
      expect(findRow(text, 't', 'd')).toContain('>INTEGER? → TEXT? <')
    })

    it('renders the "?" bold and coloured in the SVG, without a strikethrough', async () => {
      const renderer = await createTestRenderer()
      const svg = renderer.renderSvg(
        await drawTypes('a TEXT, b TEXT NOT NULL', 'a TEXT NOT NULL, b TEXT'),
      )

      expect(svg).toMatch(
        new RegExp(`font-weight="bold"[^>]*fill="${KEY_CHANGE_TEXT.removed}">\\?<`),
      )
      expect(svg).toMatch(new RegExp(`font-weight="bold"[^>]*fill="${KEY_CHANGE_TEXT.added}">\\?<`))
      expect(svg).not.toContain('line-through')
    })
  })

  it('marks keys as PK, FK, UQ and IX without numbers, each once per column', async () => {
    const twoKeys = await loadSqlite(`
      CREATE TABLE u (id INTEGER PRIMARY KEY);
      CREATE TABLE v (id INTEGER PRIMARY KEY);
      CREATE TABLE c (id INTEGER PRIMARY KEY, a INT REFERENCES u, b INT, FOREIGN KEY (a, b) REFERENCES v);`)
    const text = buildDot({
      before: twoKeys,
      after: twoKeys,
      diff: diffSchemas(twoKeys, twoKeys),
      selected: new Set(['c']),
      title: 'T',
      collapse: false,
    })

    expect(findRow(dot, 'fresh', 'book_id')).toContain('FK UQ')
    expect(findRow(dot, 'books', 'author_id')).toContain('>FK<')
    expect(findRow(dot, 'books', 'id')).toContain('>PK<')
    // a is in two foreign keys and shows FK once.
    expect(findKeyCell(findRow(text, 'c', 'a'))).toBe('FK')
    expect(findKeyCell(findRow(text, 'c', 'b'))).toBe('FK')
  })

  it('does not mark a key that another key in the table shifted, on any row', async () => {
    const sql = (columns: string) => `
      CREATE TABLE u (id INTEGER PRIMARY KEY);
      CREATE TABLE v (id INTEGER PRIMARY KEY);
      CREATE TABLE c (id INTEGER PRIMARY KEY, ${columns});`
    const old = await loadSqlite(sql('d INT REFERENCES u, e INT REFERENCES u'))
    const next = await loadSqlite(
      sql('a INT REFERENCES v, d INT REFERENCES u, e TEXT REFERENCES u'),
    )
    const shifted = buildDot({
      before: old,
      after: next,
      diff: diffSchemas(old, next),
      selected: new Set(['c']),
      title: 'T',
      collapse: true,
    })
    const d = findRow(shifted, 'c', 'd')
    const e = findRow(shifted, 'c', 'e')

    expect([findKeyCell(d), findKeyCell(e)]).toEqual(['FK', 'FK'])
    expect(d).not.toContain('BGCOLOR')
    // e is amber for its type, and its marker does not read as a key change.
    expect(e).toContain(COLORS.changed.fill)
    expect(e).toContain('INT? → TEXT?')
  })

  describe('key cell of a changed column', () => {
    const drawColumns = async (beforeSql: string, afterSql: string, table: string) => {
      const old = await loadSqlite(beforeSql)
      const next = await loadSqlite(afterSql)
      const text = buildDot({
        before: old,
        after: next,
        diff: diffSchemas(old, next),
        selected: new Set([...next.tables.keys(), ...old.tables.keys()]),
        title: 'T',
        collapse: false,
      })

      return (column: string) => findRow(text, table, column)
    }

    it('shows a marker the column gained in green and one it lost in red', async () => {
      const added = await drawColumns(
        'CREATE TABLE c (id INTEGER PRIMARY KEY, d INT);',
        'CREATE TABLE c (id INTEGER PRIMARY KEY, d INT UNIQUE);',
        'c',
      )
      const removed = await drawColumns(
        'CREATE TABLE c (id INTEGER PRIMARY KEY, d INT UNIQUE, e INT); CREATE UNIQUE INDEX c_e ON c (e);',
        'CREATE TABLE c (id INTEGER PRIMARY KEY, d INT, e INT); CREATE UNIQUE INDEX c_e ON c (e);',
        'c',
      )

      expect(findKeyCell(added('d'))).toBe('+UQ')
      expect(added('d')).toContain(COLORS.changed.fill)
      expect(findKeyCell(removed('d'))).toBe('-UQ')
      expect(findKeyCell(removed('e'))).toBe('UQ')
    })

    it('shows a marker whose every key was replaced by another in red, then green', async () => {
      const sql = (key: string, indexes: string) => `
        CREATE TABLE organizations (id TEXT PRIMARY KEY);
        CREATE TABLE stores (id TEXT PRIMARY KEY, organization_id TEXT NOT NULL REFERENCES organizations (id),
          UNIQUE (organization_id, id));
        CREATE TABLE options (id TEXT PRIMARY KEY, organization_id TEXT NOT NULL, store_id TEXT NOT NULL, ${key});
        ${indexes}`
      const row = await drawColumns(
        sql(
          'FOREIGN KEY (organization_id) REFERENCES organizations (id)',
          'CREATE INDEX options_org ON options (organization_id);',
        ),
        sql(
          'FOREIGN KEY (organization_id, store_id) REFERENCES stores (organization_id, id)',
          'CREATE INDEX options_org ON options (organization_id); CREATE INDEX options_store ON options (store_id);',
        ),
        'options',
      )

      // The foreign key to organizations became one to stores; the index on organization_id stays.
      expect(findKeyCell(row('organization_id'))).toBe('-FK +FK IX')
      expect(findKeyCell(row('store_id'))).toBe('+FK +IX')
    })

    it('shows a kept key plain and adds a red or green marker when a key with it was lost or gained', async () => {
      const row = await drawColumns(
        `CREATE TABLE u (id INTEGER PRIMARY KEY);
         CREATE TABLE v (id INTEGER PRIMARY KEY, w INT, UNIQUE (id, w));
         CREATE TABLE c (id INTEGER PRIMARY KEY, d INT REFERENCES u, e INT UNIQUE, f INT REFERENCES u,
           g INT, FOREIGN KEY (d) REFERENCES v);
         CREATE UNIQUE INDEX c_e ON c (e);`,
        `CREATE TABLE u (id INTEGER PRIMARY KEY);
         CREATE TABLE v (id INTEGER PRIMARY KEY, w INT, UNIQUE (id, w));
         CREATE TABLE c (id INTEGER PRIMARY KEY, d INT REFERENCES u, e INT UNIQUE, f INT REFERENCES u,
           g INT, FOREIGN KEY (f, g) REFERENCES v (id, w));`,
        'c',
      )

      // d kept its key to u and lost the one to v; e lost a second unique index.
      expect(row('d')).toContain(COLORS.changed.fill)
      expect(findKeyCell(row('d'))).toBe('FK -FK')
      expect(row('e')).toContain(COLORS.changed.fill)
      expect(findKeyCell(row('e'))).toBe('UQ -UQ')
      // f kept its key to u and gained (f, g) to v.
      expect(row('f')).toContain(COLORS.changed.fill)
      expect(findKeyCell(row('f'))).toBe('FK +FK')
    })

    it('shows a kept, a lost and a gained key with the same marker as three markers', async () => {
      const row = await drawColumns(
        `CREATE TABLE u (id INTEGER PRIMARY KEY);
         CREATE TABLE v (id INTEGER PRIMARY KEY);
         CREATE TABLE x (id INTEGER PRIMARY KEY);
         CREATE TABLE c (id INTEGER PRIMARY KEY, d INT REFERENCES u, FOREIGN KEY (d) REFERENCES v);`,
        `CREATE TABLE u (id INTEGER PRIMARY KEY);
         CREATE TABLE v (id INTEGER PRIMARY KEY);
         CREATE TABLE x (id INTEGER PRIMARY KEY);
         CREATE TABLE c (id INTEGER PRIMARY KEY, d INT REFERENCES u, FOREIGN KEY (d) REFERENCES x);`,
        'c',
      )

      expect(findKeyCell(row('d'))).toBe('FK -FK +FK')
    })

    it('shows a primary key that was added or dropped on the column', async () => {
      const added = await drawColumns(
        'CREATE TABLE t (id INT, s INT);',
        'CREATE TABLE t (id INT PRIMARY KEY, s INT);',
        't',
      )
      const dropped = await drawColumns(
        'CREATE TABLE t (id INT PRIMARY KEY, s INT);',
        'CREATE TABLE t (id INT, s INT);',
        't',
      )

      expect(findKeyCell(added('id'))).toBe('+PK')
      expect(findKeyCell(dropped('id'))).toBe('-PK')
    })

    it('renders the colours without a strikethrough in the SVG', async () => {
      const old = await loadSqlite('CREATE TABLE c (id INTEGER PRIMARY KEY, d INT UNIQUE, e INT);')
      const next = await loadSqlite('CREATE TABLE c (id INTEGER PRIMARY KEY, d INT, e INT UNIQUE);')
      const renderer = await createTestRenderer()
      const svg = renderer.renderSvg(
        buildDot({
          before: old,
          after: next,
          diff: diffSchemas(old, next),
          selected: new Set(['c']),
          title: 'T',
          collapse: false,
        }),
      )

      expect(svg).toMatch(new RegExp(`fill="${KEY_CHANGE_TEXT.removed}">&#45;UQ<`))
      expect(svg).toMatch(new RegExp(`fill="${KEY_CHANGE_TEXT.added}">\\+UQ<`))
      expect(svg).not.toContain('line-through')
    })

    it('leaves the markers of removed, added and unchanged columns as they were', async () => {
      const row = await drawColumns(
        `CREATE TABLE u (id INTEGER PRIMARY KEY);
         CREATE TABLE c (id INTEGER PRIMARY KEY, d INT REFERENCES u, e INT REFERENCES u, f INT REFERENCES u);
         CREATE INDEX c_e ON c (e);`,
        `CREATE TABLE u (id INTEGER PRIMARY KEY);
         CREATE TABLE c (id INTEGER PRIMARY KEY, d INT REFERENCES u, e INT REFERENCES u, g INT REFERENCES u);`,
        'c',
      )

      expect(findKeyCell(row('f'))).toBe('FK')
      expect(row('f')).toContain(COLORS.removed.fill)
      expect(findKeyCell(row('g'))).toBe('FK')
      expect(row('g')).toContain(COLORS.added.fill)
      // An ordinary index is not a key change, so e stays muted and shows only its new markers.
      expect(findKeyCell(row('e'))).toBe('FK')
      expect(row('e')).not.toContain('BGCOLOR')
      expect(row('e')).not.toContain('FONT COLOR')
      expect(findKeyCell(row('d'))).toBe('FK')
    })
  })

  it('writes a primary key that was added, dropped or moved under the columns', async () => {
    const draw = async (beforeColumns: string, afterColumns: string) => {
      const old = await loadSqlite(`CREATE TABLE t (${beforeColumns});`)
      const next = await loadSqlite(`CREATE TABLE t (${afterColumns});`)

      return listRows(
        buildDot({
          before: old,
          after: next,
          diff: diffSchemas(old, next),
          selected: new Set(['t']),
          title: 'T',
          collapse: true,
        }),
        't',
      ).join('')
    }
    const added = await draw('id INT, s INT', 'id INT, s INT, PRIMARY KEY (s, id)')
    const dropped = await draw('id INT PRIMARY KEY, s INT', 'id INT, s INT')
    const moved = await draw('id INT PRIMARY KEY, s INT', 'id INT, s INT, PRIMARY KEY (s, id)')
    const same = await draw('id INT PRIMARY KEY, s INT, n INT', 'id INT PRIMARY KEY, s INT, n TEXT')

    expect(added).toContain('+ PK (s, id)')
    expect(added).toContain(COLORS.added.fill)
    expect(dropped).toContain('- PK (id)')
    expect(moved).toContain('~ PK: columns (id) → (s, id)')
    expect(same).not.toContain('PK (')
    expect(same).not.toContain('PK:')
  })

  it('colours a column whose foreign key points at another table', () => {
    const pubId = findRow(dot, 'books', 'pub_id')

    expect(pubId).toContain(COLORS.changed.fill)
    // A foreign key on both sides, but it points at another table.
    expect(findKeyCell(pubId)).toBe('-FK +FK')
  })

  it('mutes unchanged tables and rows', () => {
    const title = findRow(dot, 'books', 'title')

    expect(title).not.toContain('BGCOLOR')
    // Muted text uses the node's default colour.
    expect(title).not.toContain('FONT COLOR')
    expect(dot).toContain(`fontcolor="${MUTED.text}"`)
    expect(dot).toContain(`BGCOLOR="${MUTED.header}" ALIGN="CENTER"><B>authors</B>`)
  })

  it('adds footer rows for removed indexes, referential actions and moved relationships', () => {
    const books = listRows(dot, 'books').join('')

    expect(books).toContain('- IX (title)')
    expect(books).toContain('~ FK (author_id) to authors: ON DELETE NO ACTION → CASCADE')
    expect(books).toMatch(
      new RegExp(
        `BGCOLOR="${COLORS.changed.fill}" ALIGN="LEFT" BALIGN="LEFT"><FONT COLOR="[^"]+"><FONT POINT-SIZE="9">~ FK \\(author_id\\)`,
      ),
    )
    expect(books).toContain('- FK (pub_id) to publishers')
    expect(books).toContain('+ FK (pub_id) to imprints')
  })

  it('sets the footer rows apart with a rule, and only on tables that have them', () => {
    const books = listRows(dot, 'books')
    const rule = books.findIndex((row) =>
      row.includes(`HEIGHT="2" CELLPADDING="0" BGCOLOR="${BORDER}"`),
    )

    // Row 7 is pub_id, the last column.
    expect(rule).toBe(8)
    // Only footer rows set BALIGN.
    expect(books.slice(rule + 1).every((row) => row.includes('BALIGN="LEFT"'))).toBe(true)
    expect(books.slice(rule + 1).join('')).toContain('- IX (title)')
    expect(listRows(dot, 'wide').join('')).not.toContain('HEIGHT=')
  })

  describe('long footer rows', () => {
    const drawFooterText = async (beforeSql: string, afterSql: string, table: string) => {
      const prev = await loadSqlite(beforeSql)
      const next = await loadSqlite(afterSql)

      return listRows(
        buildDot({
          before: prev,
          after: next,
          diff: diffSchemas(prev, next),
          selected: new Set([...next.tables.keys()]),
          title: 'T',
          collapse: true,
        }),
        table,
      ).join('')
    }

    it('puts each change of a foreign key on a line of its own under its name', async () => {
      const sql = (key: string) => `
        CREATE TABLE categories (id INTEGER PRIMARY KEY, store_id INT, UNIQUE (store_id, id));
        CREATE TABLE products (id INTEGER PRIMARY KEY, store_id INT, category_id INT, ${key});`
      const text = await drawFooterText(
        sql('FOREIGN KEY (category_id) REFERENCES categories ON DELETE SET NULL'),
        sql('FOREIGN KEY (store_id, category_id) REFERENCES categories (store_id, id)'),
        'products',
      )

      expect(text).toContain(
        '~ FK (store_id, category_id) to categories<BR/>' +
          // The arrow is not ASCII, so each line with one gets a space of room.
          '   columns (category_id) → (store_id, category_id) <BR/>' +
          '   ON DELETE SET NULL → NO ACTION ',
      )
    })

    it('breaks a part too long for a line before its arrow, and cuts only pathological text', async () => {
      const expression = `coalesce(nullif("admin_name", ''), "display_name")`
      const huge = `x${'y'.repeat(200)}`
      const text = await drawFooterText(
        `CREATE TABLE t (a INT, b INT, admin_name TEXT, display_name TEXT, ${huge} INT);
         CREATE UNIQUE INDEX t_u ON t (a, ${expression}); CREATE INDEX t_h ON t (${huge}) WHERE a > 0;`,
        `CREATE TABLE t (a INT, b INT, admin_name TEXT, display_name TEXT, ${huge} INT);
         CREATE UNIQUE INDEX t_u ON t (b, ${expression}); CREATE INDEX t_h ON t (${huge}) WHERE a > 0;`,
        't',
      )
      // The names lose their quotes; the string literal keeps its own.
      const shown = `coalesce(nullif(admin_name, &#39;&#39;), display_name)`

      expect(text).toContain(`~ UQ<BR/>   columns (a, ${shown})<BR/>      → (b, ${shown}) `)
      // The partial index is listed with its WHERE clause on its own line, its name cut.
      expect(text).toMatch(/IX\* \(xy+\.\.\.<BR\/> {3}WHERE a &gt; 0/)
    })
  })

  it('draws a paired index as one amber row and keeps the rows of unpaired indexes', async () => {
    const create = (
      extra: string,
    ) => `CREATE TABLE items (id INTEGER PRIMARY KEY, org TEXT, store TEXT, sku TEXT, note TEXT);
      ${extra}`
    const prev = await loadSqlite(
      create('CREATE INDEX items_org ON items (org); CREATE INDEX items_note ON items (note);'),
    )
    const next = await loadSqlite(
      create(
        'CREATE INDEX items_org ON items (org, store); CREATE INDEX items_sku ON items (sku);',
      ),
    )
    const items = listRows(
      buildDot({
        before: prev,
        after: next,
        diff: diffSchemas(prev, next),
        selected: new Set(['items']),
        title: 'T',
        collapse: true,
      }),
      'items',
    ).join('')

    expect(items).toContain('~ IX: columns (org) → (org, store)')
    expect(items).toMatch(
      new RegExp(
        `BGCOLOR="${COLORS.changed.fill}" ALIGN="LEFT" BALIGN="LEFT"><FONT COLOR="[^"]+"><FONT POINT-SIZE="9">~ IX:`,
      ),
    )
    expect(items).not.toContain('- IX (org)')
    expect(items).not.toContain('+ IX (org, store)')
    expect(items).toContain('- IX (note)')
    expect(items).toContain('+ IX (sku)')
  })

  it('writes index columns without the quotes the database wrote, drawing the same keys', async () => {
    const drawQuoted = async (quote: (name: string) => string) => {
      const create = (keys: string[], extra: string) => `
        CREATE TABLE items (id INTEGER PRIMARY KEY, org TEXT, store TEXT, "first name" TEXT);
        CREATE INDEX items_org ON items (${keys.map(quote).join(',')}); ${extra}`
      const prev = await loadSqlite(create(['org'], ''))
      const next = await loadSqlite(
        create(
          ['org', 'store'],
          `CREATE UNIQUE INDEX items_name ON items (${quote('store')}, "first name");`,
        ),
      )
      const text = buildDot({
        before: prev,
        after: next,
        diff: diffSchemas(prev, next),
        selected: new Set(['items']),
        title: 'T',
        collapse: false,
      })

      return {
        rows: listRows(text, 'items').join(''),
        keys: ['org', 'store', 'first name'].map((column) =>
          findKeyCell(findRow(text, 'items', column)),
        ),
      }
    }
    const quoted = await drawQuoted((name) => `\`${name}\``)
    const bare = await drawQuoted(identity)

    expect(quoted.rows).toContain('~ IX: columns (org) → (org, store)')
    // A name with a space keeps its quotes.
    expect(quoted.rows).toContain('+ UQ (store, &quot;first name&quot;)')
    expect(quoted.rows).toBe(bare.rows)
    expect(quoted.keys).toEqual(['IX', '+UQ +IX', '+UQ'])
    expect(quoted.keys).toEqual(bare.keys)
  })

  it('names a paired index by its kind, adding its columns when only its WHERE clause changed', async () => {
    const drawIndexes = async (beforeSql: string, afterSql: string) => {
      const prev = await loadSqlite(`CREATE TABLE t (a INT, b INT, name TEXT); ${beforeSql}`)
      const next = await loadSqlite(`CREATE TABLE t (a INT, b INT, name TEXT); ${afterSql}`)

      return listRows(
        buildDot({
          before: prev,
          after: next,
          diff: diffSchemas(prev, next),
          selected: new Set(['t']),
          title: 'T',
          collapse: true,
        }),
        't',
      ).join('')
    }

    expect(
      await drawIndexes(
        'CREATE UNIQUE INDEX t_u ON t (a, name);',
        'CREATE UNIQUE INDEX t_u ON t (b, name);',
      ),
    ).toContain('~ UQ: columns (a, name) → (b, name)')
    expect(
      await drawIndexes(
        'CREATE INDEX t_a ON t (a) WHERE b > 0;',
        'CREATE INDEX t_a ON t (a) WHERE b > 1;',
      ),
    ).toContain('~ IX* (a): WHERE b &gt; 0 → b &gt; 1')
  })

  it('shows the text of partial and expression indexes that the column rows cannot show', async () => {
    const next = await loadSqlite(
      'CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT, deleted_at TEXT);',
      `CREATE INDEX users_email ON users (email) WHERE deleted_at IS NULL;
       CREATE INDEX users_lower ON users (lower(email));`,
    )
    const unchanged = buildDot({
      before: next,
      after: next,
      diff: diffSchemas(next, next),
      selected: new Set(['users']),
      title: 'T',
      collapse: true,
    })

    expect(unchanged).toContain('IX* (email) WHERE deleted_at IS NULL')
    expect(unchanged).toContain('IX (lower(email))')
  })

  it('collapses unchanged non-key columns of large tables', () => {
    const wide = listRows(dot, 'wide')

    expect(wide.some((row) => row.includes('+12 unchanged columns'))).toBe(true)
    expect(wide.some((row) => row.includes('>c99<'))).toBe(true)
    // Keys stay.
    expect(wide.some((row) => row.includes('>id<'))).toBe(true)
    expect(draw({ collapse: false })).not.toContain('unchanged column')
  })

  it('collapses a table without changes whatever its size, but not when it hides under 2 columns', async () => {
    const next = await loadSqlite(`
      CREATE TABLE small (id INTEGER PRIMARY KEY, a TEXT, b TEXT, c TEXT);
      CREATE TABLE tiny (id INTEGER PRIMARY KEY, a TEXT);
      CREATE TABLE touched (id INTEGER PRIMARY KEY, a TEXT, b TEXT, c TEXT);
    `)
    const changed = await loadSqlite(`
      CREATE TABLE small (id INTEGER PRIMARY KEY, a TEXT, b TEXT, c TEXT);
      CREATE TABLE tiny (id INTEGER PRIMARY KEY, a TEXT);
      CREATE TABLE touched (id INTEGER PRIMARY KEY, a TEXT, b TEXT, c TEXT, d TEXT);
    `)
    const text = buildDot({
      before: next,
      after: changed,
      diff: diffSchemas(next, changed),
      selected: new Set(['small', 'tiny', 'touched']),
      title: 'T',
      collapse: true,
    })

    expect(listRows(text, 'small').some((row) => row.includes('+3 unchanged columns'))).toBe(true)
    expect(listRows(text, 'small').some((row) => row.includes('>a<'))).toBe(false)
    expect(listRows(text, 'tiny').some((row) => row.includes('>a<'))).toBe(true)
    expect(listRows(text, 'touched').some((row) => row.includes('>a<'))).toBe(true)
  })

  it('draws another target twice (old dashed red, new green) and the same two tables once in amber', () => {
    const books = findNodeId(dot, 'books')
    const [publishers, imprints, authors] = ['publishers', 'imprints', 'authors'].map((table) =>
      findNodeId(dot, table),
    )
    const findEdges = (from: string, to: string) =>
      listEdges(dot).filter((line) => line.startsWith(`  ${from} -> ${to} `))

    expect(findEdges(books, publishers ?? '')[0]).toMatch(
      new RegExp(
        `arrowtail=crowodot, arrowhead=teeodot, color="${COLORS.removed.line}", penwidth=2.2, style=dashed, `,
      ),
    )
    expect(findEdges(books, imprints ?? '')[0]).toMatch(
      new RegExp(`color="${COLORS.added.line}", penwidth=2.2, label=`),
    )
    // ON DELETE changed between the same two tables: one line.
    expect(findEdges(books, authors ?? '')).toHaveLength(1)
    expect(findEdges(books, authors ?? '')[0]).toMatch(
      new RegExp(`color="${COLORS.changed.line}", penwidth=2.2, label=`),
    )
    // Unchanged lines carry no names.
    expect(dot).not.toContain('shape=plain, label=<<TABLE BORDER="0"')
    expect(
      listEdges(dot)
        .filter((line) => !line.includes('color='))
        .every((line) => /^ {2}t\d+ -> t\d+ \[arrowtail=\w+, arrowhead=\w+\];$/.test(line)),
    ).toBe(true)
  })

  it('names each coloured line by the columns of its foreign key, in the colour of the line', () => {
    const books = findNodeId(dot, 'books')
    const findEdge = (table: string) =>
      listEdges(dot).find((line) => line.startsWith(`  ${books} -> ${findNodeId(dot, table)} `))
    const label = (name: string, color: string) =>
      `label="${name}", fontcolor="${color}", fontsize=11`

    expect(findEdge('publishers')).toContain(label('pub_id', COLORS.removed.line))
    expect(findEdge('imprints')).toContain(label('pub_id', COLORS.added.line))
    expect(findEdge('authors')).toContain(label('author_id', COLORS.changed.line))
    expect(
      listEdges(dot).find((line) => line.startsWith(`  ${findNodeId(dot, 'fresh')} -> `)),
    ).toContain(label('book_id', COLORS.added.line))
    expect(
      listEdges(dot)
        .filter((line) => !line.includes('color='))
        .join(''),
    ).not.toContain('label')
  })

  it('names a line of several columns by all of them, and a removed line by its old columns', async () => {
    const sql = (key: string) => `
      CREATE TABLE p (a INT, b INT, PRIMARY KEY (a, b));
      CREATE TABLE c (id INTEGER PRIMARY KEY, a INT, b INT, ${key});`
    const old = await loadSqlite(sql('FOREIGN KEY (a, b) REFERENCES p'))
    const next = await loadSqlite(sql('FOREIGN KEY (b, a) REFERENCES p (b, a)'))
    const gone = await loadSqlite(
      'CREATE TABLE p (a INT, b INT, PRIMARY KEY (a, b)); CREATE TABLE c (id INTEGER PRIMARY KEY, a INT, b INT);',
    )
    const findLine = (before: typeof old, after: typeof old) => {
      const text = buildDot({
        before,
        after,
        diff: diffSchemas(before, after),
        selected: new Set(['c', 'p']),
        title: 'T',
        collapse: true,
      })

      return listEdges(text).find((line) => line.startsWith(`  ${findNodeId(text, 'c')} -> `))
    }

    expect(findLine(old, next)).toContain(`label="(b, a)", fontcolor="${COLORS.changed.line}"`)
    expect(findLine(old, gone)).toContain(`label="(a, b)", fontcolor="${COLORS.removed.line}"`)
  })

  it('draws a moved foreign key as one amber line to the new parent, naming the old parent below', async () => {
    const sql = (key: string) => `
      CREATE TABLE organizations (id TEXT PRIMARY KEY);
      CREATE TABLE stores (id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL REFERENCES organizations (id), UNIQUE (organization_id, id));
      CREATE TABLE options (id TEXT PRIMARY KEY, organization_id TEXT NOT NULL,
        store_id TEXT NOT NULL, ${key});`
    const old = await loadSqlite(sql('FOREIGN KEY (organization_id) REFERENCES organizations (id)'))
    const now = await loadSqlite(
      sql('FOREIGN KEY (organization_id, store_id) REFERENCES stores (organization_id, id)'),
    )
    const text = buildDot({
      before: old,
      after: now,
      diff: diffSchemas(old, now),
      selected: new Set(['organizations', 'stores', 'options']),
      title: 'T',
      collapse: true,
    })
    const options = findNodeId(text, 'options')
    const lines = listEdges(text).filter((line) => line.startsWith(`  ${options} -> `))

    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain(`${options} -> ${findNodeId(text, 'stores')} `)
    expect(lines[0]).toContain(`color="${COLORS.changed.line}"`)
    expect(lines[0]).toContain(`label="(organization_id, store_id)"`)
    expect(listRows(text, 'options').join('')).toContain(
      '~ FK (organization_id, store_id) to stores: moved from organizations',
    )
  })

  it('lays out vertically and connects boxes with curved lines, not rows', () => {
    expect(dot).toMatch(/rankdir=TB/)
    expect(dot).toMatch(/splines=spline/)
    expect(listEdges(dot).every((line) => /^ {2}t\d+ -> t\d+ \[/.test(line))).toBe(true)
  })

  it('puts lines behind boxes and draws no legend', () => {
    expect(dot).toMatch(/outputorder=edgesfirst/)
    expect(dot).toMatch(/nodesep=0.5/)
    expect(/legend/i.test(dot)).toBe(false)
  })

  it("follows NOT NULL and uniqueness at the ends of a line (crow's foot)", () => {
    const line = listEdges(dot).find((l) => l.startsWith(`  ${findNodeId(dot, 'fresh')} -> `))

    expect(line).toMatch(/arrowtail=teeodot, arrowhead=teetee/)
  })

  it('draws only the selected tables and the lines between them', () => {
    const text = draw({ selected: new Set(['fresh']) })

    expect(text).not.toContain('<B>authors</B>')
    expect(listEdges(text)).toHaveLength(0)
  })

  it('draws a placeholder when no table is selected', () => {
    expect(draw({ selected: new Set() })).toContain('label="(no tables)"')
  })

  it('escapes names that would break DOT or HTML labels, and gives wide characters room', async () => {
    const empty = await loadSqlite()
    const evil = await loadSqlite(
      `CREATE TABLE "x<B>y</B>&amp;"" ]; z" ("<TD>" TEXT DEFAULT '</TD></TR>', id INT);`,
    )
    const text = buildDot({
      before: empty,
      after: evil,
      diff: diffSchemas(empty, evil),
      selected: new Set([...evil.tables.keys()].map((key) => key.toLowerCase())),
      title: 'T "quoted" \\ title',
      collapse: true,
    })

    expect(text).toContain('x&lt;B&gt;y&lt;/B&gt;&amp;amp;&quot; ]; z')
    expect(text).toContain('label="T \\"quoted\\" \\\\ title"')
    const renderer = await createTestRenderer()

    expect(renderer.renderSvg(text)).toContain('&lt;TD&gt;')
  })

  it('draws an escaped @ and apostrophe as the characters themselves', async () => {
    const empty = await loadSqlite()
    const next = await loadSqlite('CREATE TABLE "a@b\'s" (id INT);')
    const text = buildDot({
      before: empty,
      after: next,
      diff: diffSchemas(empty, next),
      selected: new Set(["a@b's"]),
      title: 'T',
      collapse: true,
    })
    const renderer = await createTestRenderer()

    expect(text).toContain('a&#64;b&#39;s')
    expect(renderer.renderSvg(text)).toContain('a@b&#39;s')
  })

  it('adds a space per non-ASCII character to the cell text', async () => {
    const empty = await loadSqlite()
    const next = await loadSqlite('CREATE TABLE "表" (id INT);')
    const text = buildDot({
      before: empty,
      after: next,
      diff: diffSchemas(empty, next),
      selected: new Set(['表']),
      title: 'T',
      collapse: true,
    })

    expect(text).toContain('<B>+ 表 </B>')
  })

  it('draws a renamed table and column as one amber header and row, naming the old name after the new', async () => {
    const base = [
      {
        name: '001.sql',
        sql: 'CREATE TABLE authors (id INTEGER PRIMARY KEY); CREATE TABLE books (id INTEGER PRIMARY KEY, author INT REFERENCES authors, title TEXT);',
      },
    ]
    const comparison = await compareMigrations(
      {
        base,
        head: [
          ...base,
          {
            name: '002.sql',
            sql: 'ALTER TABLE books RENAME COLUMN author TO author_id; ALTER TABLE authors RENAME TO writers;',
          },
        ],
      },
      DIALECT.SQLITE,
    )
    if (comparison.kind === COMPARISON.FAILED) {
      throw comparison.error
    }

    const text = buildDot({
      before: comparison.before,
      after: comparison.after,
      diff: comparison.diff,
      selected: new Set(['writers', 'books']),
      title: 'T',
      collapse: true,
    })
    const row = findRow(text, 'books', 'author_id (renamed from author)')

    expect(text).toContain(
      `BGCOLOR="${COLORS.changed.fill}" ALIGN="CENTER"><FONT COLOR="${TEXT}"><B>~ writers (renamed from authors)</B>`,
    )

    expect(row).toContain(COLORS.changed.fill)
    expect(row).toContain('>FK<')
    expect(listRows(text, 'books')).toHaveLength(4)
    expect(listEdges(text).filter((line) => line.includes('color='))).toEqual([])
  })

  describe('defaults', () => {
    const LONG = "unixepoch('subsec') * 1000"
    const drawTable = async (beforeSql: string, afterSql: string) => {
      const base = await loadSqlite(beforeSql)
      const next = await loadSqlite(afterSql)

      return buildDot({
        before: base,
        after: next,
        diff: diffSchemas(base, next),
        selected: new Set(['t']),
        title: 'T',
        collapse: false,
      })
    }

    it('hides the default of an unchanged column and cuts a long one on an added column', async () => {
      const text = await drawTable(
        `CREATE TABLE t (id INTEGER PRIMARY KEY, same INT DEFAULT (${LONG}));`,
        `CREATE TABLE t (id INTEGER PRIMARY KEY, same INT DEFAULT (${LONG}), made INT DEFAULT (${LONG}), short INT DEFAULT 7);`,
      )

      expect(findRow(text, 't', 'same')).not.toContain('DEFAULT')
      expect(findRow(text, 't', 'short')).toContain('DEFAULT 7')
      expect(findRow(text, 't', 'made')).toContain('DEFAULT unixepoch(&#39;subsec...')
      expect(findRow(text, 't', 'made')).not.toContain('1000')
    })

    it('cuts both sides of a changed default', async () => {
      const text = await drawTable(
        `CREATE TABLE t (id INTEGER PRIMARY KEY, c INT DEFAULT (${LONG}));`,
        `CREATE TABLE t (id INTEGER PRIMARY KEY, c INT DEFAULT 'a-very-long-literal-value');`,
      )

      expect(findRow(text, 't', 'c')).toContain(
        'DEFAULT unixepoch(&#39;subsec... → &#39;a-very-long-lite...',
      )
    })

    it('cuts a default by code points, never inside a surrogate pair', async () => {
      const text = await drawTable(
        'CREATE TABLE t (id INTEGER PRIMARY KEY);',
        `CREATE TABLE t (id INTEGER PRIMARY KEY, c TEXT DEFAULT '${'a'.repeat(15)}😀😀😀😀😀');`,
      )
      const row = findRow(text, 't', 'c')

      expect(row).toMatch(new RegExp(`&#39;${'a'.repeat(15)}😀\\.\\.\\.`))
      expect(row).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])/)
    })
  })
})
