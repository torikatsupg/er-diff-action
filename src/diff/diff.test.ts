import { describe, expect, it } from 'vitest'
import { DIALECT } from '../schema/const.ts'
import { loadSchema } from '../schema/load.ts'
import { createNameRules } from '../schema/name.ts'
import type { Dialect, ForeignKey } from '../schema/type.ts'
import { identity } from '../utils/function.ts'
import { STATUS } from './const.ts'
import { applyRenames, describeIndex, diffSchemas } from './diff.ts'
import type { SchemaDiff, TableDiff } from './type.ts'

const loadFrom = (dialect: Dialect, sql: string[]) =>
  loadSchema(
    dialect,
    sql.map((s, i) => ({ name: `${String(i).padStart(3, '0')}.sql`, sql: s })),
  )

const loadSqlite = (...sql: string[]) => loadFrom(DIALECT.SQLITE, sql)

const loadPostgres = (...sql: string[]) => loadFrom(DIALECT.POSTGRES, sql)

const getTableDiff = (diff: SchemaDiff, name: string) => {
  const td = diff.tables.get(name)
  if (!td) {
    throw new Error(`no diff for table ${name}`)
  }
  return td
}

/** A column diff without the columns it pairs, to compare with toEqual. */
const summarizeColumn = (td: TableDiff, name: string) => {
  const column = td.columns.get(name)

  return column && { status: column.status, changed: column.changed }
}

const BASE = `
  CREATE TABLE authors (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
  CREATE TABLE publishers (id INTEGER PRIMARY KEY, name TEXT);
  CREATE TABLE books (id INTEGER PRIMARY KEY, title TEXT NOT NULL, price INTEGER,
    author_id INTEGER NOT NULL REFERENCES authors (id), imprint_id INTEGER REFERENCES publishers (id));
  CREATE TABLE gone (id INTEGER PRIMARY KEY);`

const listRelations = (list: ForeignKey[]) =>
  list.map((fk) => `${fk.columns.join(',')}->${fk.refTable}`)

const TO_ORGANIZATIONS = 'FOREIGN KEY (organization_id) REFERENCES organizations (id)'

const TO_STORES = 'FOREIGN KEY (organization_id, store_id) REFERENCES stores (organization_id, id)'

const CASCADING_STORES =
  'organization_id TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE'

const sqlForMove = (
  optionsKeys: string,
  storesOrganization = 'organization_id TEXT NOT NULL REFERENCES organizations (id)',
) => `
  CREATE TABLE organizations (id TEXT PRIMARY KEY);
  CREATE TABLE users (id TEXT PRIMARY KEY);
  CREATE TABLE stores (id TEXT PRIMARY KEY, ${storesOrganization}, UNIQUE (organization_id, id));
  CREATE TABLE options (id TEXT PRIMARY KEY, organization_id TEXT NOT NULL, store_id TEXT NOT NULL,
    created_by TEXT, ${optionsKeys});`

const listChanges = (diff: SchemaDiff, table: string) =>
  getTableDiff(diff, table).relations.changed.map(
    (c) => `${c.after.columns.join(',')}->${c.after.refTable}: ${c.what.join('; ')}`,
  )

const listIndexNotes = (td: TableDiff) => td.notes.filter((n) => n.includes('index'))

describe('diffSchemas', () => {
  it('finds no changes in identical schemas', async () => {
    const diff = diffSchemas(await loadSqlite(BASE), await loadSqlite(BASE))

    expect(diff.hasChanges).toBe(false)
  })

  it('finds table and column additions and removals', async () => {
    const diff = diffSchemas(
      await loadSqlite(BASE),
      await loadSqlite(
        BASE,
        'DROP TABLE gone; CREATE TABLE fresh (id INT, x TEXT); ALTER TABLE authors ADD COLUMN born INT; ALTER TABLE books DROP COLUMN price;',
      ),
    )

    expect(getTableDiff(diff, 'gone').status).toBe(STATUS.REMOVED)
    expect(getTableDiff(diff, 'gone').columns.get('id')?.status).toBe(STATUS.REMOVED)
    expect(getTableDiff(diff, 'fresh').status).toBe(STATUS.ADDED)
    expect(getTableDiff(diff, 'authors').columns.get('born')?.status).toBe(STATUS.ADDED)
    expect(getTableDiff(diff, 'books').columns.get('price')?.status).toBe(STATUS.REMOVED)
    expect(diff.tables.has('publishers')).toBe(false)
  })

  it('marks type, NULL and default changes on the column and says what changed', async () => {
    const before = await loadSqlite(
      'CREATE TABLE u (id INTEGER PRIMARY KEY); CREATE TABLE t (id INTEGER PRIMARY KEY, a INTEGER, b TEXT, c INT DEFAULT 1, d TEXT, e VARCHAR(10), g INT, f INT);',
    )
    const after = await loadSqlite(
      'CREATE TABLE u (id INTEGER PRIMARY KEY); CREATE TABLE t (id INTEGER PRIMARY KEY, a TEXT, b TEXT NOT NULL, c INT DEFAULT 2, d TEXT UNIQUE, e varchar(10), g int, f INT REFERENCES u);',
    )
    const t = getTableDiff(diffSchemas(before, after), 't')

    expect(summarizeColumn(t, 'a')).toEqual({ status: STATUS.CHANGED, changed: { type: true } })
    expect(summarizeColumn(t, 'b')).toEqual({ status: STATUS.CHANGED, changed: { notNull: true } })
    expect(summarizeColumn(t, 'c')).toEqual({ status: STATUS.CHANGED, changed: { default: true } })
    // A key is not part of the column: the notes of the index and the foreign key say what changed.
    expect(t.columns.has('d')).toBe(false)
    expect(t.columns.has('f')).toBe(false)
    // The declared type is compared as SQLite reports it.
    expect(summarizeColumn(t, 'e')).toEqual({ status: STATUS.CHANGED, changed: { type: true } })
    // SQLite itself reports both INT and int as INT.
    expect(t.columns.has('g')).toBe(false)
    expect(t.notes).toContain('column a: type INTEGER → TEXT')
    expect(t.notes).toContain('column b: NULL → NOT NULL')
    expect(t.notes).toContain('column c: default 1 → 2')
    expect(t.notes).toContain('unique index (d) added')
    expect(t.notes).toContain('foreign key (f) to u added')
    expect(t.notes.filter((note) => note.includes('keys'))).toEqual([])
  })

  it('keeps both versions of a changed table and column', async () => {
    const before = await loadSqlite('CREATE TABLE t (id INTEGER PRIMARY KEY, a INTEGER, b INT);')
    const after = await loadSqlite('CREATE TABLE t (id INTEGER PRIMARY KEY, a TEXT, c INT);')
    const t = getTableDiff(diffSchemas(before, after), 't')

    expect(t.before).toBe(before.tables.get('t'))
    expect(t.after).toBe(after.tables.get('t'))
    expect(t.columns.get('a')?.before?.type).toBe('INTEGER')
    expect(t.columns.get('a')?.after?.type).toBe('TEXT')
    expect(t.columns.get('b')?.after).toBeNull()
    expect(t.columns.get('c')?.before).toBeNull()
  })

  it('draws a re-pointed foreign key as the old line removed and a new one added', async () => {
    const after = await loadSqlite(
      BASE.replace('REFERENCES publishers (id)', 'REFERENCES imprints (id)'),
      'CREATE TABLE imprints (id INTEGER PRIMARY KEY);',
    )
    const books = getTableDiff(diffSchemas(await loadSqlite(BASE), after), 'books')

    expect(listRelations(books.relations.removed)).toEqual(['imprint_id->publishers'])
    expect(listRelations(books.relations.added)).toEqual(['imprint_id->imprints'])
    expect(books.relations.changed).toEqual([])
    expect(books.notes).toContain('foreign key (imprint_id): now references imprints')
    // Only the foreign key changed, so the table is changed and the column is not.
    expect(books.status).toBe(STATUS.CHANGED)
    expect(books.columns.size).toBe(0)
    expect(books.notes).toEqual(['foreign key (imprint_id): now references imprints'])
  })

  it('does not mark a column whose foreign key only got another number', async () => {
    const sql = (columns: string) => `
      CREATE TABLE u (id INTEGER PRIMARY KEY);
      CREATE TABLE v (id INTEGER PRIMARY KEY);
      CREATE TABLE c (id INTEGER PRIMARY KEY, ${columns});`
    const diff = diffSchemas(
      await loadSqlite(sql('d INT REFERENCES u, e INT REFERENCES u')),
      await loadSqlite(sql('a INT REFERENCES v, d INT REFERENCES u, e TEXT REFERENCES u')),
    )
    const c = getTableDiff(diff, 'c')

    // The foreign key added on a does not change what the keys of d and e mean.
    expect(c.columns.has('d')).toBe(false)
    expect(summarizeColumn(c, 'e')).toEqual({ status: STATUS.CHANGED, changed: { type: true } })
    expect(c.notes).toEqual([
      'column e: type INT → TEXT',
      'column a added',
      'foreign key (a) to v added',
    ])
  })

  it('moves a foreign key to a parent whose own key leads back to the old parent', async () => {
    const diff = diffSchemas(
      await loadSqlite(sqlForMove(TO_ORGANIZATIONS)),
      await loadSqlite(sqlForMove(TO_STORES)),
    )
    const options = getTableDiff(diff, 'options')

    expect(options.relations.removed).toEqual([])
    expect(options.relations.added).toEqual([])
    expect(
      options.relations.moved.map((m) => listRelations([m.before, m.after]).join(' => ')),
    ).toEqual(['organization_id->organizations => organization_id,store_id->stores'])
    expect(options.notes).toContain(
      'foreign key (organization_id) to organizations moved to (organization_id, store_id) to stores',
    )

    // ON DELETE CASCADE kept by the new key and by the new parent's key.
    const cascading = getTableDiff(
      diffSchemas(
        await loadSqlite(sqlForMove(`${TO_ORGANIZATIONS} ON DELETE CASCADE`, CASCADING_STORES)),
        await loadSqlite(sqlForMove(`${TO_STORES} ON DELETE CASCADE`, CASCADING_STORES)),
      ),
      'options',
    )
    expect(cascading.relations.moved).toHaveLength(1)
  })

  it('keeps the removed line when the new key does not carry the old one to its parent', async () => {
    const plainStores = 'organization_id TEXT NOT NULL'
    const cases = [
      // The new parent does not reference the old one.
      [sqlForMove(TO_ORGANIZATIONS, plainStores), sqlForMove(TO_STORES, plainStores)],
      // The new key leaves out the old key's column.
      [sqlForMove(TO_ORGANIZATIONS), sqlForMove('FOREIGN KEY (store_id) REFERENCES stores (id)')],
      // The added column allows NULL, and a NULL skips the new key's check.
      [
        sqlForMove(TO_ORGANIZATIONS),
        sqlForMove(TO_STORES).replace('store_id TEXT NOT NULL', 'store_id TEXT'),
      ],
      // The new key does not keep the old key's ON DELETE CASCADE.
      [
        sqlForMove(`${TO_ORGANIZATIONS} ON DELETE CASCADE`, CASCADING_STORES),
        sqlForMove(TO_STORES, CASCADING_STORES),
      ],
      // The new parent's key to the old parent does not keep it.
      [
        sqlForMove(`${TO_ORGANIZATIONS} ON DELETE CASCADE`),
        sqlForMove(`${TO_STORES} ON DELETE CASCADE`),
      ],
      // Another key is removed too, so which one moved is a guess.
      [
        sqlForMove(`${TO_ORGANIZATIONS}, FOREIGN KEY (created_by) REFERENCES users (id)`),
        sqlForMove(TO_STORES),
      ],
    ] as const
    const results = await Promise.all(
      cases.map(async ([before, after]) =>
        getTableDiff(diffSchemas(await loadSqlite(before), await loadSqlite(after)), 'options'),
      ),
    )

    for (const options of results) {
      expect(options.relations.moved).toEqual([])
      expect(listRelations(options.relations.removed)).toContain('organization_id->organizations')
    }
  })

  it('treats a cardinality change between the same tables as one changed relationship', async () => {
    const after = await loadSqlite(
      BASE.replace('imprint_id INTEGER REFERENCES', 'imprint_id INTEGER NOT NULL REFERENCES'),
    )
    const diff = diffSchemas(await loadSqlite(BASE), after)
    const books = getTableDiff(diff, 'books')

    expect(books.relations.removed).toEqual([])
    expect(books.relations.added).toEqual([])
    expect(listChanges(diff, 'books')).toEqual(['imprint_id->publishers: to publishers 0..1 → 1'])
  })

  it('treats an ON DELETE / ON UPDATE change as one changed relationship', async () => {
    const after = await loadSqlite(
      BASE.replace(
        'REFERENCES authors (id)',
        'REFERENCES authors (id) ON DELETE CASCADE ON UPDATE RESTRICT',
      ),
    )
    const diff = diffSchemas(await loadSqlite(BASE), after)

    expect(listChanges(diff, 'books')).toEqual([
      'author_id->authors: ON DELETE NO ACTION → CASCADE; ON UPDATE NO ACTION → RESTRICT',
    ])
    expect(getTableDiff(diff, 'books').notes).toContain(
      'foreign key (author_id) to authors: ON DELETE NO ACTION → CASCADE; ON UPDATE NO ACTION → RESTRICT',
    )
  })

  it('treats a change of the referenced columns as one changed relationship', async () => {
    const sql = (ref: string) =>
      `CREATE TABLE a (id INTEGER PRIMARY KEY, code TEXT UNIQUE); CREATE TABLE b (id INTEGER PRIMARY KEY, a_ref INT REFERENCES a (${ref}));`
    const diff = diffSchemas(await loadSqlite(sql('id')), await loadSqlite(sql('code')))

    expect(listChanges(diff, 'b')).toEqual(['a_ref->a: a(id) → a(code)'])
    expect(getTableDiff(diff, 'b').columns.size).toBe(0)
  })

  it('treats the only foreign key to a table on each side as one, when its columns changed (SQLite)', async () => {
    const before = await loadSqlite(`
      CREATE TABLE copies (branch INT, no INT, PRIMARY KEY (branch, no));
      CREATE TABLE loans (id INTEGER PRIMARY KEY, branch INT NOT NULL REFERENCES copies (branch), no INT NOT NULL);`)
    const after = await loadSqlite(`
      CREATE TABLE copies (branch INT, no INT, PRIMARY KEY (branch, no));
      CREATE TABLE loans (id INTEGER PRIMARY KEY, branch INT NOT NULL, no INT NOT NULL, FOREIGN KEY (branch, no) REFERENCES copies (branch, no));`)
    const diff = diffSchemas(before, after)
    const loans = getTableDiff(diff, 'loans')

    expect(loans.relations.removed).toEqual([])
    expect(loans.relations.added).toEqual([])
    expect(listChanges(diff, 'loans')).toEqual([
      'branch,no->copies: columns (branch) → (branch, no)',
    ])
    expect(loans.notes).toEqual([
      'foreign key (branch, no) to copies: columns (branch) → (branch, no)',
    ])
  })

  it('keeps foreign keys whose columns changed apart when two point at the same table', async () => {
    const sql = (fks: string) => `
      CREATE TABLE u (store INT, id INT, PRIMARY KEY (store, id));
      CREATE TABLE p (id INTEGER PRIMARY KEY, store INT, created_by INT, updated_by INT, ${fks});`
    const one = (column: string) => `FOREIGN KEY (${column}) REFERENCES u (id)`
    const two = (column: string) => `FOREIGN KEY (store, ${column}) REFERENCES u (store, id)`
    const twoRemoved = getTableDiff(
      diffSchemas(
        await loadSqlite(sql(`${one('created_by')}, ${one('updated_by')}`)),
        await loadSqlite(sql(two('created_by'))),
      ),
      'p',
    )
    const twoAdded = getTableDiff(
      diffSchemas(
        await loadSqlite(sql(one('created_by'))),
        await loadSqlite(sql(`${two('created_by')}, ${two('updated_by')}`)),
      ),
      'p',
    )

    expect(twoRemoved.relations.changed).toEqual([])
    expect(listRelations(twoRemoved.relations.removed)).toEqual(['created_by->u', 'updated_by->u'])
    expect(listRelations(twoRemoved.relations.added)).toEqual(['store,created_by->u'])
    expect(twoRemoved.notes).toContain('foreign key (created_by) to u removed')
    expect(twoAdded.relations.changed).toEqual([])
    expect(listRelations(twoAdded.relations.removed)).toEqual(['created_by->u'])
    expect(listRelations(twoAdded.relations.added)).toEqual([
      'store,created_by->u',
      'store,updated_by->u',
    ])
    expect(twoAdded.notes).toContain('foreign key (store, created_by) to u added')
  })

  it('keeps the identity of a named constraint by its name (PostgreSQL)', async () => {
    const base = 'CREATE TABLE copies (branch int, no int, PRIMARY KEY (branch, no));'
    const loans = (name: string, action: string) =>
      `${base} CREATE TABLE loans (id int PRIMARY KEY, branch int NOT NULL, no int NOT NULL,
        CONSTRAINT ${name} FOREIGN KEY (branch, no) REFERENCES copies ${action});`
    const before = await loadPostgres(loans('loans_copy_fkey', ''))

    const same = diffSchemas(
      before,
      await loadPostgres(loans('loans_copy_fkey', 'ON DELETE CASCADE')),
    )
    expect(listChanges(same, 'loans')).toEqual(['branch,no->copies: ON DELETE NO ACTION → CASCADE'])

    // Another name is still the only constraint to copies, so the label tells the name.
    const renamed = diffSchemas(
      before,
      await loadPostgres(loans('loans_copy_fk', 'ON DELETE CASCADE')),
    )
    expect(listChanges(renamed, 'loans')).toEqual([
      'branch,no->copies: name loans_copy_fkey → loans_copy_fk; ON DELETE NO ACTION → CASCADE',
    ])
  })

  it('treats a named constraint whose columns and name changed as one, when it is the only one to its table (PostgreSQL)', async () => {
    const sql = (fk: string) => `
      CREATE TABLE options (store_id int, id int, PRIMARY KEY (id), UNIQUE (store_id, id));
      CREATE TABLE product_options (id int PRIMARY KEY, store_id int NOT NULL, option_id int NOT NULL, ${fk});`
    const diff = diffSchemas(
      await loadPostgres(
        sql(
          'CONSTRAINT product_options_option_id_fk FOREIGN KEY (option_id) REFERENCES options (id)',
        ),
      ),
      await loadPostgres(
        sql(
          'CONSTRAINT product_options_store_id_option_id_fk FOREIGN KEY (store_id, option_id) REFERENCES options (store_id, id)',
        ),
      ),
    )
    const productOptions = getTableDiff(diff, 'product_options')

    expect(productOptions.relations.removed).toEqual([])
    expect(productOptions.relations.added).toEqual([])
    // The new name only spells the new columns, so the label leaves it out.
    expect(listChanges(diff, 'product_options')).toEqual([
      'store_id,option_id->options: columns (option_id) → (store_id, option_id)',
    ])
  })

  it('keeps two named constraints to the same table apart when both changed their columns (PostgreSQL)', async () => {
    const sql = (fks: string) => `
      CREATE TABLE u (store int, id int PRIMARY KEY, UNIQUE (store, id));
      CREATE TABLE p (id int PRIMARY KEY, store int, created_by int, updated_by int, ${fks});`
    const one = (column: string) =>
      `CONSTRAINT p_${column}_fk FOREIGN KEY (${column}) REFERENCES u (id)`
    const two = (column: string) =>
      `CONSTRAINT p_store_${column}_fk FOREIGN KEY (store, ${column}) REFERENCES u (store, id)`
    const p = getTableDiff(
      diffSchemas(
        await loadPostgres(sql(`${one('created_by')}, ${one('updated_by')}`)),
        await loadPostgres(sql(`${two('created_by')}, ${two('updated_by')}`)),
      ),
      'p',
    )

    expect(p.relations.changed).toEqual([])
    expect(listRelations(p.relations.removed)).toEqual(['created_by->u', 'updated_by->u'])
    expect(listRelations(p.relations.added)).toEqual(['store,created_by->u', 'store,updated_by->u'])
  })

  it('pairs two foreign keys to the same table by their columns', async () => {
    const sql = (action: string) =>
      `CREATE TABLE u (id INTEGER PRIMARY KEY); CREATE TABLE p (id INTEGER PRIMARY KEY, created_by INT REFERENCES u, updated_by INT REFERENCES u ${action});`
    const diff = diffSchemas(await loadSqlite(sql('')), await loadSqlite(sql('ON DELETE SET NULL')))

    expect(listChanges(diff, 'p')).toEqual(['updated_by->u: ON DELETE NO ACTION → SET NULL'])
  })

  it('notes a primary key that was added, dropped or moved, with the table changed for it alone', async () => {
    const diffKeys = async (old: string, now: string) => {
      const table = (key: string) =>
        `CREATE TABLE t (id INT NOT NULL, s INT NOT NULL${key ? `, PRIMARY KEY (${key})` : ''});`
      const t = getTableDiff(
        diffSchemas(await loadPostgres(table(old)), await loadPostgres(table(now))),
        't',
      )

      return { status: t.status, columns: t.columns.size, notes: t.notes }
    }
    const changed = (note: string) => ({ status: STATUS.CHANGED, columns: 0, notes: [note] })

    expect(await diffKeys('', 'id')).toEqual(changed('primary key (id) added'))
    expect(await diffKeys('id', '')).toEqual(changed('primary key (id) removed'))
    expect(await diffKeys('id', 's, id')).toEqual(changed('primary key: columns (id) → (s, id)'))
    expect(await diffKeys('id, s', 's, id')).toEqual(
      changed('primary key: columns (id, s) → (s, id)'),
    )
  })

  it('lists unchanged relationships nowhere', async () => {
    const diff = diffSchemas(
      await loadSqlite(BASE),
      await loadSqlite(BASE, 'ALTER TABLE books ADD COLUMN x INT;'),
    )

    expect(getTableDiff(diff, 'books').relations).toEqual({
      removed: [],
      added: [],
      changed: [],
      moved: [],
    })
  })

  it('finds indexes and unique constraints added and removed', async () => {
    const before = await loadSqlite(
      'CREATE TABLE t (a INT, b INT, c INT, UNIQUE (a, b)); CREATE INDEX t_c ON t (c);',
    )
    const after = await loadSqlite(
      'CREATE TABLE t (a INT, b INT, c INT, UNIQUE (a, c)); CREATE INDEX t_b ON t (b);',
    )
    const t = getTableDiff(diffSchemas(before, after), 't')

    expect(t.indexes.removed.map((i) => i.columns?.join(','))).toEqual(['a,b', 'c'])
    expect(t.indexes.added.map((i) => i.columns?.join(','))).toEqual(['a,c', 'b'])
    // Only the keys changed, so the table is changed and no column is.
    expect(t.status).toBe(STATUS.CHANGED)
    expect(t.columns.size).toBe(0)
  })

  it('does not report an index that only has another name', async () => {
    const diff = diffSchemas(
      await loadSqlite('CREATE TABLE t (a INT); CREATE INDEX old_name ON t (a);'),
      await loadSqlite('CREATE TABLE t (a INT); CREATE INDEX new_name ON t (a);'),
    )

    expect(diff.hasChanges).toBe(false)
  })

  describe('index pairing', () => {
    const diffIndexNotes = async (beforeSql: string, afterSql: string) =>
      listIndexNotes(
        getTableDiff(diffSchemas(await loadSqlite(beforeSql), await loadSqlite(afterSql)), 't'),
      )

    it('pairs a removed and an added index of the same kind that share a column', async () => {
      // (store_id, id) shares nothing with the old key, so (store_id, name) is the only candidate.
      const before = await loadSqlite(
        'CREATE TABLE t (id INT, organization_id INT, store_id INT, name TEXT, UNIQUE (organization_id, name));',
      )
      const after = await loadSqlite(`
        CREATE TABLE t (id INT, organization_id INT, store_id INT, name TEXT,
          UNIQUE (store_id, id), UNIQUE (store_id, name));`)
      const t = getTableDiff(diffSchemas(before, after), 't')

      expect(listIndexNotes(t)).toEqual([
        'unique index (store_id, name): columns (organization_id, name) → (store_id, name)',
        'unique index (store_id, id) added',
      ])
      expect(t.indexes.changed.map((c) => [c.before.keys, c.after.keys])).toEqual([
        ['organization_id, name', 'store_id, name'],
      ])
      // The diagram still marks the old key removed and the new one added.
      expect(t.indexes.removed).toHaveLength(1)
      expect(t.indexes.added).toHaveLength(2)
    })

    it('pairs indexes whose shared key part is an expression', async () => {
      const notes = await diffIndexNotes(
        'CREATE TABLE t (a INT, b INT, c TEXT); CREATE UNIQUE INDEX t_x ON t (a, lower(c));',
        'CREATE TABLE t (a INT, b INT, c TEXT); CREATE UNIQUE INDEX t_y ON t (b, lower( c ));',
      )

      expect(notes).toEqual([
        'unique index (b, lower( c )): columns (a, lower(c)) → (b, lower( c ))',
      ])
    })

    it('keeps the lines when either side has two candidates', async () => {
      expect(
        await diffIndexNotes(
          'CREATE TABLE t (a INT, b INT, c INT); CREATE INDEX t_ab ON t (a, b);',
          'CREATE TABLE t (a INT, b INT, c INT); CREATE INDEX t_ac ON t (a, c); CREATE INDEX t_bc ON t (b, c);',
        ),
      ).toEqual(['index (a, b) removed', 'index (a, c) added', 'index (b, c) added'])
      expect(
        await diffIndexNotes(
          'CREATE TABLE t (a INT, b INT, c INT); CREATE INDEX t_ac ON t (a, c); CREATE INDEX t_bc ON t (b, c);',
          'CREATE TABLE t (a INT, b INT, c INT); CREATE INDEX t_ab ON t (a, b);',
        ),
      ).toEqual(['index (a, c) removed', 'index (b, c) removed', 'index (a, b) added'])
    })

    it('does not pair indexes of another kind or without a common column', async () => {
      expect(
        await diffIndexNotes(
          'CREATE TABLE t (a INT, b INT, c INT, UNIQUE (a, b));',
          'CREATE TABLE t (a INT, b INT, c INT); CREATE INDEX t_ac ON t (a, c);',
        ),
      ).toEqual(['unique index (a, b) removed', 'index (a, c) added'])
      expect(
        await diffIndexNotes(
          'CREATE TABLE t (a INT, b INT); CREATE UNIQUE INDEX t_a ON t (a);',
          'CREATE TABLE t (a INT, b INT); CREATE UNIQUE INDEX t_a ON t (a, b) WHERE b > 0;',
        ),
      ).toEqual(['unique index (a) removed', 'partial unique index (a, b) WHERE b > 0 added'])
      expect(
        await diffIndexNotes(
          'CREATE TABLE t (a INT, b INT); CREATE INDEX t_a ON t (a);',
          'CREATE TABLE t (a INT, b INT); CREATE INDEX t_b ON t (b);',
        ),
      ).toEqual(['index (a) removed', 'index (b) added'])
    })

    it('pairs PostgreSQL indexes by their key columns', async () => {
      const diff = diffSchemas(
        await loadPostgres('CREATE TABLE t (a int, b int, c int, UNIQUE (a, b));'),
        await loadPostgres('CREATE TABLE t (a int, b int, c int, UNIQUE (c, b));'),
      )

      expect(listIndexNotes(getTableDiff(diff, 't'))).toEqual([
        'unique index (c, b): columns (a, b) → (c, b)',
      ])
    })

    it('names what changed in a paired index: the columns, the WHERE clause, or else the definition', async () => {
      const where = await diffIndexNotes(
        'CREATE TABLE t (a INT, b INT); CREATE INDEX t_a ON t (a) WHERE b > 0;',
        'CREATE TABLE t (a INT, b INT); CREATE INDEX t_a ON t (a) WHERE b > 1;',
      )
      const both = await diffIndexNotes(
        'CREATE TABLE t (a INT, b INT); CREATE INDEX t_a ON t (a) WHERE b > 0;',
        'CREATE TABLE t (a INT, b INT); CREATE INDEX t_a ON t (a, b) WHERE b > 1;',
      )
      const method = diffSchemas(
        await loadPostgres('CREATE TABLE t (a int); CREATE INDEX t_a ON t (a);'),
        await loadPostgres('CREATE TABLE t (a int); CREATE INDEX t_a ON t USING hash (a);'),
      )

      expect(where).toEqual(['partial index (a) WHERE b > 1: WHERE b > 0 → b > 1'])
      expect(both).toEqual([
        'partial index (a, b) WHERE b > 1: columns (a) → (a, b); WHERE b > 0 → b > 1',
      ])
      expect(listIndexNotes(getTableDiff(method, 't'))).toEqual([
        'index (a): definition CREATE INDEX t_a ON public.t USING btree (a) → CREATE INDEX t_a ON public.t USING hash (a)',
      ])
    })
  })

  describe('index text', () => {
    const sql = (quote: (name: string) => string, keys: string) => `
      CREATE TABLE t (id INTEGER PRIMARY KEY, organization_id INT, store_id INT, "first name" TEXT, code TEXT);
      CREATE INDEX t_org ON t (${keys.split(',').map(quote).join(',')});
      CREATE UNIQUE INDEX t_code ON t (${quote('code')}, "first name") WHERE ${quote('code')} <> '"x"';`
    const diffQuoted = async (quote: (name: string) => string) =>
      getTableDiff(
        diffSchemas(
          await loadSqlite(sql(quote, 'organization_id')),
          await loadSqlite(sql(quote, 'organization_id,store_id')),
        ),
        't',
      )

    it('shows names without the quotes the database wrote, and compares the text as written', async () => {
      const quoted = await diffQuoted((name) => `\`${name}\``)
      const bare = await diffQuoted(identity)
      const [change] = quoted.indexes.changed
      const unique = quoted.after?.indexes.find((index) => index.unique)

      // A name that needs its quotes keeps them; the string literal stays as written.
      expect(quoted.notes).toEqual([
        'index (organization_id, store_id): columns (organization_id) → (organization_id, store_id)',
      ])
      expect(bare.notes).toEqual(quoted.notes)
      expect(unique && describeIndex(unique, createNameRules(DIALECT.SQLITE))).toBe(
        `partial unique index (code, "first name") WHERE code <> '"x"'`,
      )
      // The keys keep the database's text, and the signatures and the pairing are the same.
      expect(change?.before.keys).toBe('`organization_id`')
      expect(change?.after.keys).toBe('`organization_id`,`store_id`')
      expect(quoted.indexes.changed.map((c) => c.after.signature)).toEqual(
        bare.indexes.changed.map((c) => c.after.signature),
      )
      expect(quoted.columns).toEqual(bare.columns)
    })

    it('shows PostgreSQL names without quotes unless they need them', async () => {
      const diff = diffSchemas(
        await loadPostgres(
          'CREATE TABLE t ("storeId" int, "order" int, "user" int, "first name" text);',
        ),
        await loadPostgres(
          `CREATE TABLE t ("storeId" int, "order" int, "user" int, "first name" text);
           CREATE INDEX t_x ON t ("storeId", "order", "user", "first name") WHERE "user" IS NOT NULL;`,
        ),
      )
      const [index] = getTableDiff(diff, 't').indexes.added

      expect(listIndexNotes(getTableDiff(diff, 't'))).toEqual([
        'partial index (storeId, order, "user", "first name") WHERE "user" IS NOT NULL added',
      ])
      expect(index?.keys).toBe('"storeId", "order", "user", "first name"')
    })
  })

  it('diffs views, triggers and checks separately', async () => {
    const diff = diffSchemas(
      await loadSqlite('CREATE TABLE t (a INT); CREATE VIEW v AS SELECT 1;'),
      await loadSqlite(
        'CREATE TABLE t (a INT CHECK (a > 0)); CREATE VIEW v AS SELECT 2; CREATE VIEW w AS SELECT 1;',
      ),
    )

    expect(diff.tables.size).toBe(0)
    expect(diff.hasChanges).toBe(true)
    expect(diff.others.added.map((o) => o.name)).toEqual(['t: CHECK (a > 0)', 'w'])
    expect(diff.others.changed.map((o) => o.name)).toEqual(['v'])
  })

  it('marks every table of an empty base as added (both dialects)', async () => {
    const sqlite = diffSchemas(await loadSqlite(), await loadSqlite(BASE))
    expect([...sqlite.tables.values()].map((t) => t.status)).toEqual([
      STATUS.ADDED,
      STATUS.ADDED,
      STATUS.ADDED,
      STATUS.ADDED,
    ])

    const postgres = diffSchemas(await loadPostgres(), await loadPostgres(BASE))
    expect(postgres.tables.size).toBe(4)
  })

  it('compares names exactly in PostgreSQL but not in SQLite', async () => {
    const postgres = diffSchemas(
      await loadPostgres('CREATE TABLE "Users" (id int);'),
      await loadPostgres('CREATE TABLE users (id int);'),
    )
    const sqlite = diffSchemas(
      await loadSqlite('CREATE TABLE "Users" (id int);'),
      await loadSqlite('CREATE TABLE users (id int);'),
    )

    expect(getTableDiff(postgres, 'Users').status).toBe(STATUS.REMOVED)
    expect(getTableDiff(postgres, 'users').status).toBe(STATUS.ADDED)
    expect(sqlite.hasChanges).toBe(false)
  })
})

describe('applyRenames', () => {
  it('compares a renamed table with itself, and references to it follow the rename', async () => {
    const before = await loadSqlite(
      'CREATE TABLE staff (id INTEGER PRIMARY KEY, name TEXT); CREATE TABLE shifts (id INT, staff_id INT REFERENCES staff);',
    )
    const after = await loadSqlite(
      'CREATE TABLE employees (id INTEGER PRIMARY KEY, name TEXT, email TEXT); CREATE TABLE shifts (id INT, staff_id INT REFERENCES employees);',
    )
    const diff = diffSchemas(
      applyRenames(before, { tables: [{ from: 'staff', to: 'employees' }], columns: [] }),
      after,
    )
    const employees = getTableDiff(diff, 'employees')

    expect([...diff.tables.keys()]).toEqual(['employees'])
    expect(employees.status).toBe(STATUS.CHANGED)
    expect(employees.renamedFrom).toBe('staff')
    expect(employees.notes).toEqual(['table renamed from staff', 'column email added'])
  })

  it('leaves a rename that was not applied as a removed and an added table', async () => {
    const before = await loadSqlite('CREATE TABLE staff (id INTEGER PRIMARY KEY);')
    const after = await loadSqlite('CREATE TABLE employees (id INTEGER PRIMARY KEY);')
    const diff = diffSchemas(before, after)

    expect(getTableDiff(diff, 'staff').status).toBe(STATUS.REMOVED)
    expect(getTableDiff(diff, 'employees').status).toBe(STATUS.ADDED)
    expect(getTableDiff(diff, 'employees').renamedFrom).toBeUndefined()
  })

  it('returns the same schema when there is nothing to rename', async () => {
    const before = await loadSqlite('CREATE TABLE staff (id INTEGER PRIMARY KEY);')

    expect(applyRenames(before, { tables: [], columns: [] })).toBe(before)
  })
})

describe('describeIndex', () => {
  it('describes unique, partial and expression indexes', async () => {
    const schema = await loadSqlite(`
      CREATE TABLE u (id INTEGER PRIMARY KEY, email TEXT, deleted_at TEXT);
      CREATE INDEX u_email ON u (email);
      CREATE UNIQUE INDEX u_live ON u (email) WHERE deleted_at IS NULL;
      CREATE UNIQUE INDEX u_lower ON u (lower(email));`)
    const indexes = schema.tables.get('u')?.indexes ?? []

    expect(
      indexes.map((index) => describeIndex(index, createNameRules(DIALECT.SQLITE))).sort(),
    ).toEqual([
      'index (email)',
      'partial unique index (email) WHERE deleted_at IS NULL',
      'unique index (lower(email))',
    ])
  })
})
