import { describe, expect, it } from 'vitest'
import { identity } from '../utils/function.ts'
import { MigrationError } from './migrationError.ts'
import { loadPostgres } from './postgres.ts'

const loadFrom = async (...sqls: string[]) =>
  (await loadPostgres(sqls.map((sql, i) => ({ name: `${String(i).padStart(3, '0')}.sql`, sql }))))
    .schema

describe('loadPostgres', () => {
  it('runs a CONCURRENTLY statement on its own after multibyte text and inside ALTER TABLE', async () => {
    const schema = await loadFrom(`
      CREATE TABLE p (id int, note text DEFAULT '日本語') PARTITION BY RANGE (id);
      CREATE TABLE p1 PARTITION OF p FOR VALUES FROM (0) TO (10);
      COMMENT ON TABLE p IS 'é';
      ALTER TABLE p DETACH PARTITION p1 CONCURRENTLY;
      CREATE INDEX CONCURRENTLY p1_id ON p1 (id);`)

    expect([...schema.tables.keys()]).toEqual(['p', 'p1'])
    expect(schema.tables.get('p1')?.indexes.map((i) => i.name)).toEqual(['p1_id'])
  })

  it('leaves SQL that does not parse to PGlite, which names the error', async () => {
    const error = await loadFrom('CREATE TABLE a (id int); CREATE TABLE (').catch(identity)

    expect(error).toBeInstanceOf(MigrationError)
    expect((error as MigrationError).message).toContain('syntax error at or near "("')
  })

  it('starts every load from an empty database, not from what an earlier load migrated', async () => {
    await loadFrom('CREATE TABLE a (id int);')
    const schema = await loadFrom('CREATE TABLE a (id bigint); CREATE TABLE b (id int);')

    expect([...schema.tables.keys()]).toEqual(['a', 'b'])
    expect(schema.tables.get('a')?.columns.map((c) => c.type)).toEqual(['bigint'])
  })
})
