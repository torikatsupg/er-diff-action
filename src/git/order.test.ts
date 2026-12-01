import { describe, expect, it } from 'vitest'
import { orderFiles } from './order.ts'

const order = (paths: string[]) =>
  orderFiles(paths.map((path) => ({ path }))).map((file) => file.path)

describe('orderFiles', () => {
  it('compares numbers inside names as numbers so 2 comes before 10', () => {
    expect(
      order([
        'db/10_c.sql',
        'db/2_b.sql',
        'db/1_a.sql',
        'db/V2__x.sql',
        'db/V10__y.sql',
        'db/V2__a.sql',
      ]),
    ).toEqual([
      'db/1_a.sql',
      'db/2_b.sql',
      'db/10_c.sql',
      'db/V2__a.sql',
      'db/V2__x.sql',
      'db/V10__y.sql',
    ])
  })

  it('orders by file name across directories, then by full path', () => {
    expect(order(['b/2.sql', 'a/10.sql', 'a/2.sql'])).toEqual(['a/2.sql', 'b/2.sql', 'a/10.sql'])
  })

  it('does not change the list it is given', () => {
    const files = [{ path: 'b.sql' }, { path: 'a.sql' }]
    orderFiles(files)

    expect(files.map((file) => file.path)).toEqual(['b.sql', 'a.sql'])
  })
})
