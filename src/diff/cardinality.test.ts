import { describe, expect, it } from 'vitest'
import { DIALECT } from '../schema/const.ts'
import { loadSchema } from '../schema/load.ts'
import { deriveRelationEnds } from './cardinality.ts'
import { CARDINALITY, SYMBOL } from './const.ts'

const PARENT = 'CREATE TABLE p (id INTEGER PRIMARY KEY, a INT, b INT, UNIQUE (a, b));'

const deriveEnds = async (sql: string) => {
  const schema = await loadSchema(DIALECT.SQLITE, [
    { name: '000.sql', sql: PARENT },
    { name: '001.sql', sql },
  ])
  const table = schema.tables.get('c')
  const fk = table?.foreignKeys[0]
  if (!table || !fk) {
    throw new Error('the test SQL must create table c with a foreign key')
  }
  return deriveRelationEnds(table, fk)
}

describe('deriveRelationEnds', () => {
  it('NOT NULL, non-unique FK: exactly one parent, zero or more children', async () => {
    expect(
      await deriveEnds('CREATE TABLE c (id INTEGER PRIMARY KEY, p_id INT NOT NULL REFERENCES p);'),
    ).toEqual({ parent: CARDINALITY.ONE, child: CARDINALITY.ZERO_OR_MORE })
  })

  it('nullable FK: zero or one parent', async () => {
    expect(
      await deriveEnds('CREATE TABLE c (id INTEGER PRIMARY KEY, p_id INT REFERENCES p);'),
    ).toEqual({ parent: CARDINALITY.ZERO_OR_ONE, child: CARDINALITY.ZERO_OR_MORE })
  })

  it('unique FK: zero or one child', async () => {
    expect(
      await deriveEnds(
        'CREATE TABLE c (id INTEGER PRIMARY KEY, p_id INT NOT NULL UNIQUE REFERENCES p);',
      ),
    ).toEqual({ parent: CARDINALITY.ONE, child: CARDINALITY.ZERO_OR_ONE })
  })

  it('FK that is the primary key: one-to-one', async () => {
    expect(await deriveEnds('CREATE TABLE c (p_id INTEGER PRIMARY KEY REFERENCES p);')).toEqual({
      parent: CARDINALITY.ONE,
      child: CARDINALITY.ZERO_OR_ONE,
    })
  })

  it('composite FK is required only if every column is NOT NULL', async () => {
    expect(
      await deriveEnds(
        'CREATE TABLE c (x INT NOT NULL, y INT, FOREIGN KEY (x, y) REFERENCES p (a, b));',
      ),
    ).toEqual({ parent: CARDINALITY.ZERO_OR_ONE, child: CARDINALITY.ZERO_OR_MORE })
  })

  it('composite FK is unique if a unique key is within its columns', async () => {
    expect(
      await deriveEnds(
        'CREATE TABLE c (x INT NOT NULL, y INT NOT NULL, PRIMARY KEY (x, y), FOREIGN KEY (x, y) REFERENCES p (a, b));',
      ),
    ).toEqual({ parent: CARDINALITY.ONE, child: CARDINALITY.ZERO_OR_ONE })
  })

  it('a unique key wider than the FK does not make the FK unique', async () => {
    expect(
      await deriveEnds(
        'CREATE TABLE c (x INT NOT NULL, y INT NOT NULL, z INT, UNIQUE (x, y, z), FOREIGN KEY (x, y) REFERENCES p (a, b));',
      ),
    ).toEqual({ parent: CARDINALITY.ONE, child: CARDINALITY.ZERO_OR_MORE })
  })
})

describe('SYMBOL', () => {
  it("maps every cardinality to a Graphviz crow's foot arrow", () => {
    expect(SYMBOL).toEqual({
      one: 'teetee',
      zeroOrOne: 'teeodot',
      oneOrMore: 'crowtee',
      zeroOrMore: 'crowodot',
    })
  })
})
