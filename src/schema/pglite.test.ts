import { PGlite } from '@electric-sql/pglite'
import { describe, expect, it, vi } from 'vitest'
import { identity } from '../utils/function.ts'
import { startEmptyPglite } from './pglite.ts'

describe('startEmptyPglite', () => {
  it('closes the first database when its dump fails, and runs initdb again on the next call', async () => {
    const dump = vi
      .spyOn(PGlite.prototype, 'dumpDataDir')
      .mockRejectedValueOnce(new Error('dump failed'))
    const error = await startEmptyPglite().catch(identity)

    expect((error as Error).message).toBe('dump failed')
    expect((dump.mock.contexts[0] as PGlite | undefined)?.closed).toBe(true)

    const first = await startEmptyPglite()
    await first.exec('CREATE TABLE a (id int);')
    await first.close()
    const later = await startEmptyPglite()
    const tables = await later.query("SELECT 1 FROM pg_tables WHERE tablename = 'a'")
    await later.close()

    expect(dump).toHaveBeenCalledTimes(2)
    expect(tables.rows).toEqual([])
  })
})
