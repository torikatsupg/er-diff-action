import { describe, expect, it } from 'vitest'
import { DIALECT } from '../schema/const.ts'
import { loadSchema } from '../schema/load.ts'
import type { Dialect } from '../schema/type.ts'
import { applyRenames, diffSchemas } from './diff.ts'
import { findRisks } from './risk.ts'

const loadFrom = (dialect: Dialect, sql: string[]) =>
  loadSchema(
    dialect,
    sql.map((s, i) => ({ name: `${String(i).padStart(3, '0')}.sql`, sql: s })),
  )

const listRisks = async (
  beforeSql: string,
  afterSql: string,
  dialect: Dialect = DIALECT.SQLITE,
) => {
  const before = await loadFrom(dialect, [beforeSql])
  const after = await loadFrom(dialect, [afterSql])
  return findRisks(diffSchemas(before, after), dialect).map((r) => `${r.kind}: ${r.object}`)
}

const BASE = `
  CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT, name TEXT);
  CREATE TABLE posts (id INTEGER PRIMARY KEY, user_id INT REFERENCES users, title TEXT);
  CREATE INDEX posts_title ON posts (title);`

describe('findRisks', () => {
  it('lists dropped tables and columns, but not a dropped index', async () => {
    const after = `${BASE.replace(', title TEXT', '').replace('CREATE INDEX posts_title ON posts (title);', '')}DROP TABLE users;`

    expect(await listRisks(BASE, after)).toEqual([
      'column removed: posts.title',
      'table removed: users',
    ])
  })

  it('lists a new NOT NULL column only without a default, and only on existing tables', async () => {
    // A default fills the new column, and a new table holds no rows.
    expect(
      await listRisks(
        BASE,
        `${BASE} ALTER TABLE users ADD COLUMN age INT NOT NULL DEFAULT 0; CREATE TABLE fresh (x INT NOT NULL);`,
      ),
    ).toEqual([])
    expect(await listRisks(BASE, `${BASE} ALTER TABLE posts ADD COLUMN body TEXT;`)).toEqual([])
    expect(await listRisks(BASE, `${BASE} ALTER TABLE users ADD COLUMN age INT NOT NULL;`)).toEqual(
      ['not null added: users.age'],
    )
  })

  it('lists an existing column made NOT NULL, with or without a default', async () => {
    expect(await listRisks(BASE, BASE.replace('email TEXT', 'email TEXT NOT NULL'))).toEqual([
      'not null set: users.email',
    ])
    // A default does not fill the NULLs the column already holds.
    expect(
      await listRisks(BASE, BASE.replace('email TEXT', "email TEXT NOT NULL DEFAULT ''")),
    ).toEqual(['not null set: users.email'])
  })

  it('does not list a column made nullable', async () => {
    expect(await listRisks(BASE.replace('email TEXT', 'email TEXT NOT NULL'), BASE)).toEqual([])
  })

  it('lists type changes, unique constraints and new foreign keys', async () => {
    const after = `${BASE.replace('name TEXT)', 'name INTEGER, team_id INT REFERENCES users)')}CREATE UNIQUE INDEX users_email ON users (email);`

    expect(await listRisks(BASE, after)).toEqual([
      'type changed: users.name: TEXT → INTEGER',
      'unique added: users(email)',
      'foreign key added: users(team_id) to users',
    ])
  })

  describe('paired indexes', () => {
    it('lists a unique key whose columns changed once', async () => {
      expect(
        await listRisks(
          'CREATE TABLE t (org_id INT, store_id INT, name TEXT, UNIQUE (org_id, name));',
          'CREATE TABLE t (org_id INT, store_id INT, name TEXT, UNIQUE (store_id, name));',
        ),
      ).toEqual(['unique changed: t: (org_id, name) → (store_id, name)'])
    })

    it('lists a unique key changed to one that holds the primary key as dropped', async () => {
      expect(
        await listRisks(
          'CREATE TABLE t (id INT PRIMARY KEY, org_id INT, name TEXT, UNIQUE (org_id, name));',
          'CREATE TABLE t (id INT PRIMARY KEY, org_id INT, name TEXT, UNIQUE (org_id, name, id));',
        ),
      ).toEqual(['unique removed: t(org_id, name)'])
    })

    it('keeps the drop and the new unique key when the pairing is ambiguous', async () => {
      expect(
        await listRisks(
          'CREATE TABLE t (a INT, b INT, c INT, UNIQUE (a, b));',
          'CREATE TABLE t (a INT, b INT, c INT, UNIQUE (a, c), UNIQUE (b, c));',
        ),
      ).toEqual(['unique added: t(a, c)', 'unique added: t(b, c)', 'unique removed: t(a, b)'])
    })
  })

  describe('changes that cannot fail on existing rows', () => {
    it('leaves out non-unique indexes that are added, dropped or changed', async () => {
      expect(
        await listRisks(
          'CREATE TABLE t (a INT, b INT, c INT); CREATE INDEX t_a ON t (a); CREATE INDEX t_bc ON t (b, c);',
          'CREATE TABLE t (a INT, b INT, c INT); CREATE INDEX t_b ON t (b); CREATE INDEX t_ac ON t (a, c);',
        ),
      ).toEqual([])
    })

    it.each([DIALECT.SQLITE, DIALECT.POSTGRES])(
      '%s: leaves out a new unique key on the primary key, alone or with other columns',
      async (dialect) => {
        const before = 'CREATE TABLE t (store_id int, id int, name text, PRIMARY KEY (id));'

        expect(
          await listRisks(
            before,
            `${before} CREATE UNIQUE INDEX t_id ON t (id); CREATE UNIQUE INDEX t_store_id ON t (store_id, id);`,
            dialect,
          ),
        ).toEqual([])
        expect(
          await listRisks(
            before,
            `${before} CREATE UNIQUE INDEX t_store_name ON t (store_id, name);`,
            dialect,
          ),
        ).toEqual(['unique added: t(store_id, name)'])
      },
    )

    it('needs every column of a composite primary key', async () => {
      const before = 'CREATE TABLE t (a INT, b INT, c INT, PRIMARY KEY (a, b));'

      expect(
        await listRisks(before, `${before} CREATE UNIQUE INDEX t_bac ON t (b, a, c);`),
      ).toEqual([])
      expect(await listRisks(before, `${before} CREATE UNIQUE INDEX t_ac ON t (a, c);`)).toEqual([
        'unique added: t(a, c)',
      ])
    })

    it('reads the primary key of the table after the change', async () => {
      expect(
        await listRisks(
          'CREATE TABLE t (id INT, a INT, b INT, PRIMARY KEY (id));',
          'CREATE TABLE t (id INT, a INT, b INT, PRIMARY KEY (id, a), UNIQUE (id, b), UNIQUE (id, a, b));',
        ),
      ).toEqual(['primary key changed: t: (id) → (id, a)', 'unique added: t(id, b)'])
    })

    it('lists a new unique key on a table without a primary key', async () => {
      expect(
        await listRisks(
          'CREATE TABLE t (a INT, b INT);',
          'CREATE TABLE t (a INT, b INT, UNIQUE (a, b));',
        ),
      ).toEqual(['unique added: t(a, b)'])
    })

    it('lists a dropped unique key even when it holds the primary key, as a foreign key may use it', async () => {
      expect(
        await listRisks(
          'CREATE TABLE t (id INT PRIMARY KEY, s INT, UNIQUE (s, id));',
          'CREATE TABLE t (id INT PRIMARY KEY, s INT);',
        ),
      ).toEqual(['unique removed: t(s, id)'])
    })
  })

  it('reports ON DELETE changed to CASCADE once, not as a new foreign key', async () => {
    expect(
      await listRisks(BASE, BASE.replace('REFERENCES users', 'REFERENCES users ON DELETE CASCADE')),
    ).toEqual(['on delete cascade: posts(user_id) to users (was NO ACTION)'])
  })

  it('lists a foreign key whose columns changed as added, though it is drawn as one line', async () => {
    const sql = (fk: string) => `
      CREATE TABLE options (store_id INT, id INT, PRIMARY KEY (store_id, id));
      CREATE TABLE product_options (id INTEGER PRIMARY KEY, store_id INT, option_id INT, ${fk});`

    expect(
      await listRisks(
        sql('FOREIGN KEY (option_id) REFERENCES options (id)'),
        sql('FOREIGN KEY (store_id, option_id) REFERENCES options (store_id, id)'),
      ),
    ).toEqual(['foreign key added: product_options(store_id, option_id) to options'])
  })

  it('lists views, triggers and checks when added or removed', async () => {
    expect(
      await listRisks(
        `${BASE} CREATE VIEW v AS SELECT 1;`,
        `${BASE} CREATE VIEW w AS SELECT 1; CREATE TRIGGER t AFTER INSERT ON users BEGIN SELECT 1; END;`,
      ),
    ).toEqual(['other removed: view v', 'other added: trigger t', 'other added: view w'])
  })

  it('lists a view or a check whose definition changed', async () => {
    expect(
      await listRisks(
        'CREATE TABLE t (a INT CHECK (a > 0)); CREATE VIEW v AS SELECT 1;',
        'CREATE TABLE t (a INT CHECK (a > 10)); CREATE VIEW v AS SELECT 2;',
      ),
    ).toEqual([
      'other removed: check constraint t: CHECK (a > 0)',
      'check added: t: CHECK (a > 10)',
      'other changed: view v',
    ])
  })

  describe('primary key', () => {
    it('lists a change of the primary key columns', async () => {
      expect(
        await listRisks(
          'CREATE TABLE t (a INT, b INT, c INT, PRIMARY KEY (a));',
          'CREATE TABLE t (a INT, b INT, c INT, PRIMARY KEY (a, b));',
        ),
      ).toEqual(['primary key changed: t: (a) → (a, b)'])
    })

    it('lists a key added to or dropped from a table without one', async () => {
      expect(
        await listRisks('CREATE TABLE t (a INT);', 'CREATE TABLE t (a INT PRIMARY KEY);'),
      ).toEqual(['primary key changed: t: — → (a)'])
      expect(
        await listRisks('CREATE TABLE t (a INT PRIMARY KEY);', 'CREATE TABLE t (a INT);'),
      ).toEqual(['primary key changed: t: (a) → —'])
    })

    it('does not list a new table or an unchanged key', async () => {
      expect(await listRisks(BASE, `${BASE} CREATE TABLE fresh (id INT PRIMARY KEY);`)).toEqual([])
    })
  })

  it('works the same for postgres', async () => {
    expect(
      await listRisks(
        'CREATE TABLE users (id int PRIMARY KEY, email text); CREATE TABLE posts (id int PRIMARY KEY, user_id int REFERENCES users);',
        `CREATE TABLE users (id int PRIMARY KEY, email text NOT NULL UNIQUE);
         CREATE TABLE posts (id int PRIMARY KEY, user_id int REFERENCES users ON DELETE CASCADE);`,
        DIALECT.POSTGRES,
      ),
    ).toEqual([
      'on delete cascade: posts(user_id) to users (was NO ACTION)',
      'not null set: users.email',
      'unique added: users(email)',
    ])
  })

  it('lists a table rename', async () => {
    const before = await loadFrom(DIALECT.SQLITE, ['CREATE TABLE staff (id INT);'])
    const after = await loadFrom(DIALECT.SQLITE, ['CREATE TABLE employees (id INT);'])
    const renamed = applyRenames(before, {
      tables: [{ from: 'staff', to: 'employees' }],
      columns: [],
    })

    expect(findRisks(diffSchemas(renamed, after), DIALECT.SQLITE).map((r) => r.object)).toEqual([
      'staff → employees',
    ])
  })
})
