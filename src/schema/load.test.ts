import { describe, expect, it } from 'vitest'
import { identity } from '../utils/function.ts'
import { DIALECT } from './const.ts'
import { loadMigrations, loadSchema } from './load.ts'
import { MigrationError } from './migrationError.ts'
import type { Dialect, Schema } from './type.ts'

const loadFrom = (dialect: Dialect, sqls: string[]) =>
  loadSchema(
    dialect,
    sqls.map((sql, i) => ({ name: `${String(i).padStart(3, '0')}.sql`, sql })),
  )

const loadSqlite = (...sqls: string[]) => loadFrom(DIALECT.SQLITE, sqls)

const loadPostgres = (...sqls: string[]) => loadFrom(DIALECT.POSTGRES, sqls)

const listOthers = (schema: Schema) => schema.others.map((o) => `${o.kind}:${o.name}`)

// The same schema in both dialects. Reading either must give the same common shape
// (apart from type names, which each database spells its own way).
const SQLITE_DDL = `
  CREATE TABLE authors (id INTEGER PRIMARY KEY, name TEXT NOT NULL, born INTEGER DEFAULT 0);
  CREATE TABLE books (
    id INTEGER PRIMARY KEY, title TEXT NOT NULL, isbn TEXT UNIQUE,
    author_id INTEGER NOT NULL REFERENCES authors (id) ON DELETE CASCADE,
    edition INTEGER, series TEXT,
    UNIQUE (title, edition));
  CREATE TABLE copies (branch INTEGER NOT NULL, no INTEGER NOT NULL, book_id INTEGER REFERENCES books (id) ON UPDATE SET NULL,
    PRIMARY KEY (branch, no));
  CREATE TABLE loans (id INTEGER PRIMARY KEY, branch INTEGER, no INTEGER,
    FOREIGN KEY (branch, no) REFERENCES copies (branch, no));
  CREATE INDEX books_series ON books (series);
  CREATE UNIQUE INDEX books_partial ON books (series) WHERE series IS NOT NULL;
  CREATE INDEX books_lower ON books (lower(title));`
const POSTGRES_DDL = SQLITE_DDL.replace(/INTEGER PRIMARY KEY/g, 'integer PRIMARY KEY')

const toShape = (schema: Schema) =>
  [...schema.tables.values()].map((t) => ({
    name: t.name,
    columns: t.columns.map((c) => [c.name, c.notNull, c.pk, c.default]),
    foreignKeys: t.foreignKeys.map((f) => [
      f.columns.join(','),
      f.refTable,
      f.refColumns.join(','),
      f.onDelete,
      f.onUpdate,
    ]),
    indexes: t.indexes.map((i) => [i.columns?.join(',') ?? null, i.unique, i.partial]),
    uniques: t.uniques.map((u) => u.join(',')),
  }))

describe('loadSchema', () => {
  it('reads sqlite and postgres into the same common shape', async () => {
    const sqlite = await loadSqlite(SQLITE_DDL)
    const postgres = await loadPostgres(POSTGRES_DDL)

    expect(toShape(postgres)).toEqual(toShape(sqlite))
    expect(sqlite.dialect).toBe('sqlite')
    expect(postgres.dialect).toBe('postgres')
    expect(toShape(sqlite).find((t) => t.name === 'books')?.indexes).toEqual([
      ['isbn', true, false],
      ['series', true, true],
      ['title,edition', true, false],
      ['series', false, false],
      [null, false, false],
    ])
  })

  it('sqlite: resolves implicit references, case-insensitive names and actions', async () => {
    const schema = await loadSqlite(`
      CREATE TABLE Parent (a INT, b INT, PRIMARY KEY (a, b));
      CREATE TABLE child (id INTEGER PRIMARY KEY, pa INT, pb INT, FOREIGN KEY (pa, pb) REFERENCES parent ON DELETE SET NULL);`)

    expect(schema.tables.get('child')?.foreignKeys).toEqual([
      {
        name: null,
        columns: ['pa', 'pb'],
        refTable: 'Parent',
        refColumns: ['a', 'b'],
        onDelete: 'SET NULL',
        onUpdate: 'NO ACTION',
      },
    ])
    // SQLite lets this primary key hold NULL.
    expect(schema.tables.get('Parent')?.columns[0]?.notNull).toBe(false)
  })

  it('sqlite: marks only the primary keys that can never be NULL as not null', async () => {
    const schema = await loadSqlite(`
      CREATE TABLE a (id INTEGER PRIMARY KEY);
      CREATE TABLE b (id integer PRIMARY KEY);
      CREATE TABLE c (id INT PRIMARY KEY);
      CREATE TABLE d (x TEXT, y TEXT, PRIMARY KEY (x, y)) WITHOUT ROWID;
      CREATE TABLE e (x INTEGER, y INTEGER, PRIMARY KEY (x, y));`)
    const listNotNull = (table: string) => schema.tables.get(table)?.columns.map((c) => c.notNull)

    // INTEGER PRIMARY KEY is the rowid.
    expect(listNotNull('a')).toEqual([true])
    expect(listNotNull('b')).toEqual([true])
    // INT PRIMARY KEY is not the rowid.
    expect(listNotNull('c')).toEqual([false])
    // WITHOUT ROWID enforces NOT NULL.
    expect(listNotNull('d')).toEqual([true, true])
    // A composite key of an ordinary table is not the rowid.
    expect(listNotNull('e')).toEqual([false, false])
  })

  it('postgres: compares names case-sensitively', async () => {
    const schema = await loadPostgres(
      'CREATE TABLE "Users" (id int PRIMARY KEY); CREATE TABLE users (id int PRIMARY KEY, "Name" text, name text);',
    )

    expect([...schema.tables.keys()]).toEqual(['Users', 'users'])
    expect(schema.tables.get('users')?.columns.map((c) => c.name)).toEqual(['id', 'Name', 'name'])
  })

  it('sqlite: reads the checks of a table that shares its name with a trigger', async () => {
    const schema = await loadSqlite(`
      CREATE TABLE a (x);
      CREATE TRIGGER b AFTER INSERT ON a BEGIN SELECT 1; END;
      CREATE TABLE b (y CHECK (y > 0));`)

    expect(listOthers(schema)).toEqual(['check constraint:b: CHECK (y > 0)', 'trigger:b'])
  })

  it('sqlite: keeps views, triggers, checks, generated columns and virtual tables apart', async () => {
    const schema = await loadSqlite(`
      CREATE TABLE t (a INT CHECK (a > 0), b INT GENERATED ALWAYS AS (a + 1), CONSTRAINT c CHECK (b <> ')'));
      CREATE VIEW v AS SELECT a FROM t;
      CREATE TRIGGER tr AFTER INSERT ON t BEGIN SELECT 1; END;
      CREATE VIRTUAL TABLE f USING fts5(x);`)

    // Virtual and shadow tables are not drawn.
    expect([...schema.tables.keys()]).toEqual(['t'])
    expect(schema.tables.get('t')?.columns.map((c) => c.name)).toEqual(['a'])
    expect(listOthers(schema)).toEqual([
      'check constraint:t: CHECK (a > 0)',
      "check constraint:t: CHECK (b <> ')')",
      'generated column:t.b',
      'trigger:tr',
      'view:v',
      'virtual table:f',
    ])
  })

  it('sqlite: keeps the declared type as written, trimmed', async () => {
    const schema = await loadSqlite('CREATE TABLE t (a numeric(10, 2), b);')

    expect(schema.tables.get('t')?.columns.map((c) => c.type)).toEqual(['numeric(10, 2)', ''])
  })

  it('postgres: reads schemas, generated columns, checks, views and triggers', async () => {
    const schema = await loadPostgres(`
      CREATE SCHEMA app;
      CREATE TABLE app.users (id int PRIMARY KEY, email text NOT NULL, lower_email text GENERATED ALWAYS AS (lower(email)) STORED,
        CONSTRAINT email_check CHECK (email <> ''));
      CREATE TABLE posts (id serial PRIMARY KEY, user_id int NOT NULL REFERENCES app.users ON DELETE CASCADE);
      CREATE VIEW v AS SELECT 1 AS one;
      CREATE FUNCTION f() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;
      CREATE TRIGGER tr BEFORE INSERT ON posts FOR EACH ROW EXECUTE FUNCTION f();`)
    const posts = schema.tables.get('posts')

    expect([...schema.tables.keys()]).toEqual(['app.users', 'posts'])
    expect(posts?.columns[0]).toEqual({
      name: 'id',
      type: 'integer',
      notNull: true,
      pk: 1,
      default: "nextval('posts_id_seq'::regclass)",
    })
    expect(posts?.foreignKeys[0]).toEqual({
      name: 'posts_user_id_fkey',
      columns: ['user_id'],
      refTable: 'app.users',
      refColumns: ['id'],
      onDelete: 'CASCADE',
      onUpdate: 'NO ACTION',
    })
    expect(listOthers(schema)).toEqual([
      'check constraint:app.users: email_check',
      'generated column:app.users.lower_email',
      'trigger:posts: tr',
      'view:v',
    ])
  })

  it('postgres: does not count INCLUDE columns as part of a unique key', async () => {
    const schema = await loadPostgres(`
      CREATE TABLE parent (id int PRIMARY KEY);
      CREATE TABLE child (id int PRIMARY KEY, a int REFERENCES parent, b int);
      CREATE UNIQUE INDEX child_a ON child (a) INCLUDE (b);`)
    const child = schema.tables.get('child')

    expect(child?.indexes.map((i) => i.columns)).toEqual([['a']])
    expect(child?.uniques).toEqual([['id'], ['a']])
  })

  it('postgres: reads the keys and predicate of an index with a parenthesis in a string', async () => {
    const schema = await loadPostgres(`
      CREATE TABLE t (a text, b int);
      CREATE INDEX t_expr ON t ((a || ')')) WHERE a <> '(';`)

    expect(schema.tables.get('t')?.indexes.map((i) => [i.keys, i.where])).toEqual([
      ["((a || ')'::text))", "a <> '('::text"],
    ])
  })

  it('postgres: applies statements that cannot run inside a transaction block', async () => {
    const schema = await loadPostgres(
      `CREATE TABLE t (a int, b int);
      CREATE INDEX CONCURRENTLY t_a ON t (a);
      VACUUM t;
      CREATE UNIQUE INDEX t_b ON t (b)`,
      'DROP INDEX CONCURRENTLY t_a; CREATE INDEX CONCURRENTLY t_ab ON t (a, b);',
    )

    expect(schema.tables.get('t')?.indexes.map((i) => i.name)).toEqual(['t_b', 't_ab'])
  })

  it('sqlite: a unique index replacing a UNIQUE constraint on the same column has its signature', async () => {
    const constraint = await loadSqlite('CREATE TABLE t (a INT, UNIQUE (a));')
    const index = await loadSqlite('CREATE TABLE t (a INT); CREATE UNIQUE INDEX i ON t("a");')
    const readSignatures = (schema: Schema) =>
      schema.tables.get('t')?.indexes.map((i) => i.signature)

    expect(readSignatures(index)).toEqual(readSignatures(constraint))
  })

  it('sqlite: an apostrophe inside a quoted identifier does not shift the string literals in a signature', async () => {
    const schema = await loadSqlite(
      `CREATE TABLE t ("it's" INT, b TEXT); CREATE INDEX i ON t("it's") WHERE B = 'Q' AND b <> 'It''s';`,
    )

    expect(schema.tables.get('t')?.indexes.map((i) => i.signature)).toEqual([
      "index (it's) where b = 'Q' and b <> 'It''s'",
    ])
  })

  it.each([
    "ATTACH DATABASE '/tmp/er-diff-attach.db' AS x;",
    "CREATE TABLE a (id INT); /* ; */ attach '/tmp/er-diff-attach.db' AS x;",
    // SQLite reads $a$ as a parameter, so this ATTACH is a statement of its own.
    "SELECT $a$; ATTACH '/tmp/er-diff-attach.db' AS x; SELECT $a$;",
    "VACUUM INTO '/tmp/er-diff-vacuum.db';",
  ])('sqlite: refuses a migration that writes a file: %s', async (sql) => {
    const error = await loadSqlite(sql).catch(identity)

    expect(error).toBeInstanceOf(MigrationError)
    expect((error as MigrationError).message).toContain('ATTACH and VACUUM INTO are not allowed')
  })

  it('sqlite: runs a migration that only mentions ATTACH or VACUUM', async () => {
    const schema = await loadSqlite(`
      CREATE TABLE attachments (id INTEGER PRIMARY KEY, note TEXT DEFAULT 'ATTACH x');
      -- VACUUM INTO 'x';
      VACUUM;`)

    expect([...schema.tables.keys()]).toEqual(['attachments'])
  })

  it.each([
    'ALTER TABLE a RENAME TO b; INSERT INTO nope VALUES (1);',
    "ALTER TABLE a RENAME TO b; ATTACH '/tmp/er-diff-attach.db' AS x;",
  ])('sqlite: a touched migration that renames fails as when it runs whole: %s', async (sql) => {
    const files = [
      { name: '001.sql', sql: 'CREATE TABLE a (id INT);' },
      { name: '002.sql', sql },
    ]
    const whole = await loadSchema(DIALECT.SQLITE, files).catch(identity)
    const error = await loadMigrations(DIALECT.SQLITE, files, new Set(['002.sql'])).catch(identity)

    expect(error).toBeInstanceOf(MigrationError)
    expect(error).toEqual(whole)
    expect((error as MigrationError).file).toBe('002.sql')
  })

  it.each([DIALECT.SQLITE, DIALECT.POSTGRES])(
    '%s: a failing migration names the file',
    async (dialect) => {
      const error = await loadSchema(dialect, [
        { name: '001.sql', sql: 'CREATE TABLE a (id INT);' },
        { name: '002.sql', sql: 'ALTER TABLE nope ADD COLUMN c INT;' },
      ]).catch(identity)

      expect(error).toBeInstanceOf(MigrationError)
      expect((error as MigrationError).file).toBe('002.sql')
    },
  )
})
