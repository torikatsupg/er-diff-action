import { describe, expect, it } from 'vitest'
import { DIALECT } from '../schema/const.ts'
import { loadSchema } from '../schema/load.ts'
import type { Dialect, ForeignKey } from '../schema/type.ts'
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

  it('marks type, NULL, default and key changes on the column and says what changed', async () => {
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
    expect(summarizeColumn(t, 'd')).toEqual({ status: STATUS.CHANGED, changed: { keys: true } })
    // No key before, a foreign key after.
    expect(summarizeColumn(t, 'f')).toEqual({ status: STATUS.CHANGED, changed: { keys: true } })
    // The declared type is compared as SQLite reports it.
    expect(summarizeColumn(t, 'e')).toEqual({ status: STATUS.CHANGED, changed: { type: true } })
    // SQLite itself reports both INT and int as INT.
    expect(t.columns.has('g')).toBe(false)
    expect(t.notes).toContain('column a: type INTEGER → TEXT')
    expect(t.notes).toContain('column b: NULL → NOT NULL')
    expect(t.notes).toContain('column c: default 1 → 2')
    expect(t.notes).toContain('column d: keys — → UQ(d)')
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
    expect(books.columns.size).toBe(0)
    expect(books.relations.changed).toEqual([])
    expect(books.notes).toContain('foreign key (imprint_id): now references imprints')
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
      'foreign key (author_id) → authors: ON DELETE NO ACTION → CASCADE; ON UPDATE NO ACTION → RESTRICT',
    )
  })

  it('treats a change of the referenced columns as one changed relationship', async () => {
    const sql = (ref: string) =>
      `CREATE TABLE a (id INTEGER PRIMARY KEY, code TEXT UNIQUE); CREATE TABLE b (id INTEGER PRIMARY KEY, a_ref INT REFERENCES a (${ref}));`
    const diff = diffSchemas(await loadSqlite(sql('id')), await loadSqlite(sql('code')))

    expect(listChanges(diff, 'b')).toEqual(['a_ref->a: a(id) → a(code)'])
    expect(getTableDiff(diff, 'b').columns.size).toBe(0)
  })

  it('treats an unnamed foreign key on other columns as another constraint (SQLite)', async () => {
    const before = await loadSqlite(`
      CREATE TABLE copies (branch INT, no INT, PRIMARY KEY (branch, no));
      CREATE TABLE loans (id INTEGER PRIMARY KEY, branch INT NOT NULL REFERENCES copies (branch), no INT NOT NULL);`)
    const after = await loadSqlite(`
      CREATE TABLE copies (branch INT, no INT, PRIMARY KEY (branch, no));
      CREATE TABLE loans (id INTEGER PRIMARY KEY, branch INT NOT NULL, no INT NOT NULL, FOREIGN KEY (branch, no) REFERENCES copies (branch, no));`)
    const loans = getTableDiff(diffSchemas(before, after), 'loans')

    expect(listRelations(loans.relations.removed)).toEqual(['branch->copies'])
    expect(listRelations(loans.relations.added)).toEqual(['branch,no->copies'])
    expect(loans.relations.changed).toEqual([])
    expect(summarizeColumn(loans, 'no')).toEqual({
      status: STATUS.CHANGED,
      changed: { keys: true },
    })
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

    const renamed = getTableDiff(
      diffSchemas(before, await loadPostgres(loans('loans_copy_fk', 'ON DELETE CASCADE'))),
      'loans',
    )
    // Another name is another constraint.
    expect(renamed.relations.changed).toEqual([])
    expect(listRelations(renamed.relations.removed)).toEqual(['branch,no->copies'])
    expect(listRelations(renamed.relations.added)).toEqual(['branch,no->copies'])
  })

  it('pairs two foreign keys to the same table by their columns', async () => {
    const sql = (action: string) =>
      `CREATE TABLE u (id INTEGER PRIMARY KEY); CREATE TABLE p (id INTEGER PRIMARY KEY, created_by INT REFERENCES u, updated_by INT REFERENCES u ${action});`
    const diff = diffSchemas(await loadSqlite(sql('')), await loadSqlite(sql('ON DELETE SET NULL')))

    expect(listChanges(diff, 'p')).toEqual(['updated_by->u: ON DELETE NO ACTION → SET NULL'])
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
    // b left the unique key, c joined it, and a is UQ on both sides but in another key.
    expect(t.columns.get('b')?.changed.keys).toBe(true)
    expect(t.columns.get('c')?.changed.keys).toBe(true)
    expect(t.columns.get('a')?.changed.keys).toBe(true)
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
        'unique index (organization_id, name) → (store_id, name)',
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

      expect(notes).toEqual(['unique index (a, lower(c)) → (b, lower( c ))'])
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

      expect(listIndexNotes(getTableDiff(diff, 't'))).toEqual(['unique index (a, b) → (c, b)'])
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
    const diff = diffSchemas(applyRenames(before, [{ from: 'staff', to: 'employees' }]), after)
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

    expect(applyRenames(before, [])).toBe(before)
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

    expect(indexes.map(describeIndex).sort()).toEqual([
      'index (email)',
      'partial unique index (email) WHERE deleted_at IS NULL',
      'unique index (lower(email))',
    ])
  })
})
