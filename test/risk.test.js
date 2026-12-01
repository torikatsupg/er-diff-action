import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyRenames, diffSchemas } from '../src/diff.js';
import { findRisks } from '../src/risk.js';
import { pgSchema, schema } from './helpers.js';

async function risks(beforeSql, afterSql, load = schema) {
  const before = await load(beforeSql);
  const after = await load(afterSql);
  return findRisks(before, after, diffSchemas(before, after)).map((r) => `${r.kind}: ${r.text}`);
}

const BASE = `
  CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT, name TEXT);
  CREATE TABLE posts (id INTEGER PRIMARY KEY, user_id INT REFERENCES users, title TEXT);
  CREATE INDEX posts_title ON posts (title);`;

test('drops and removals', async () => {
  assert.deepEqual(await risks(BASE, BASE.replace(', title TEXT', '').replace('CREATE INDEX posts_title ON posts (title);', '') + 'DROP TABLE users;'), [
    'column removed: Drops column posts.title',
    'index removed: Drops index (title) on posts',
    'table removed: Drops table users',
  ]);
});

test('NOT NULL without a default, on existing tables only', async () => {
  assert.deepEqual(
    await risks(BASE, `${BASE} ALTER TABLE users ADD COLUMN age INT NOT NULL DEFAULT 0; CREATE TABLE fresh (x INT NOT NULL);`),
    [],
    'a default, or a new table, is fine',
  );
  assert.deepEqual(await risks(BASE, BASE.replace('email TEXT', 'email TEXT NOT NULL')), [
    'not null without default: Makes column NOT NULL users.email without a default',
  ]);
  assert.deepEqual(await risks(BASE, `${BASE} ALTER TABLE users ADD COLUMN age INT NOT NULL DEFAULT 0; ALTER TABLE posts ADD COLUMN body TEXT;`), []);
});

test('type changes, unique constraints and new foreign keys', async () => {
  assert.deepEqual(
    await risks(
      BASE,
      BASE.replace('name TEXT)', 'name INTEGER, team_id INT REFERENCES users)') + 'CREATE UNIQUE INDEX users_email ON users (email);',
    ),
    [
      'type changed: Changes the type of users.name: TEXT → INTEGER',
      'unique added: Adds a unique constraint on users (email)',
      'foreign key added: Adds a foreign key users(team_id) → users(id)',
    ],
  );
});

test('ON DELETE changed to CASCADE is reported once, not as a new foreign key', async () => {
  assert.deepEqual(await risks(BASE, BASE.replace('REFERENCES users', 'REFERENCES users ON DELETE CASCADE')), [
    'on delete cascade: Changes ON DELETE of posts(user_id) → users to CASCADE (was NO ACTION)',
  ]);
});

test('views, triggers and checks are listed when added or removed', async () => {
  assert.deepEqual(
    await risks(`${BASE} CREATE VIEW v AS SELECT 1;`, `${BASE} CREATE VIEW w AS SELECT 1; CREATE TRIGGER t AFTER INSERT ON users BEGIN SELECT 1; END;`),
    ['other removed: Drops view v', 'other added: Adds trigger t', 'other added: Adds view w'],
  );
});

test('works the same for postgres', async () => {
  assert.deepEqual(
    await risks(
      'CREATE TABLE users (id int PRIMARY KEY, email text); CREATE TABLE posts (id int PRIMARY KEY, user_id int REFERENCES users);',
      `CREATE TABLE users (id int PRIMARY KEY, email text NOT NULL UNIQUE);
       CREATE TABLE posts (id int PRIMARY KEY, user_id int REFERENCES users ON DELETE CASCADE);`,
      pgSchema,
    ),
    [
      'on delete cascade: Changes ON DELETE of posts(user_id) → users to CASCADE (was NO ACTION)',
      'not null without default: Makes column NOT NULL users.email without a default',
      'unique added: Adds a unique constraint on users (email)',
    ],
  );
});

test('a table rename is listed', async () => {
  const before = await schema('CREATE TABLE staff (id INT);');
  const after = await schema('CREATE TABLE employees (id INT);');
  const renamed = applyRenames(before, [{ from: 'staff', to: 'employees' }]);
  assert.deepEqual(findRisks(renamed, after, diffSchemas(renamed, after)).map((r) => r.text), ['Renames table staff to employees']);
});
