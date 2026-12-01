import { describe, expect, it } from 'vitest'
import { ORDER } from './const.ts'
import { orderFiles } from './order.ts'

const NAMES = ['10_c.sql', '2_b.sql', '1_a.sql', 'V2__x.sql', 'V10__y.sql', 'V2__a.sql']

const order = (paths: string[], by: typeof ORDER.NUMERIC | typeof ORDER.LEXICAL) =>
  orderFiles(
    paths.map((path) => ({ path })),
    by,
  ).map((file) => file.path)

describe('orderFiles', () => {
  it('compares numbers inside names as numbers so 2 comes before 10', () => {
    expect(
      order(
        NAMES.map((name) => `db/${name}`),
        ORDER.NUMERIC,
      ),
    ).toEqual([
      'db/1_a.sql',
      'db/2_b.sql',
      'db/10_c.sql',
      'db/V2__a.sql',
      'db/V2__x.sql',
      'db/V10__y.sql',
    ])
  })

  it('compares by code unit in lexical order, as a shell glob would list them', () => {
    expect(order(NAMES, ORDER.LEXICAL)).toEqual([
      '10_c.sql',
      '1_a.sql',
      '2_b.sql',
      'V10__y.sql',
      'V2__a.sql',
      'V2__x.sql',
    ])
  })

  it('orders by file name across directories, then by full path', () => {
    expect(order(['b/2.sql', 'a/10.sql', 'a/2.sql'], ORDER.NUMERIC)).toEqual([
      'a/2.sql',
      'b/2.sql',
      'a/10.sql',
    ])
  })

  it('puts a zero-padded number before the same number without padding', () => {
    expect(order(['1_a.sql', '01_a.sql'], ORDER.NUMERIC)).toEqual(['01_a.sql', '1_a.sql'])
  })

  it('does not change the list it is given', () => {
    const files = [{ path: 'b.sql' }, { path: 'a.sql' }]
    orderFiles(files, ORDER.LEXICAL)

    expect(files.map((file) => file.path)).toEqual(['b.sql', 'a.sql'])
  })
})
