/**
 * The data directory of an empty database, kept for the run only: initdb takes
 * several times as long as loading its result, so only the first PGlite runs it.
 * Uncompressed, it loads faster than gzipped and holds about 40 MB.
 */
let emptyDataDir: Promise<Blob> | undefined

export const startEmptyPglite = async () => {
  if (emptyDataDir !== undefined) {
    return startPglite(await emptyDataDir)
  }

  const first = startDumpedPglite()
  // Only the dump is kept: holding the first instance would keep its memory after it is closed.
  emptyDataDir = first.then((started) => started.dataDir)
  try {
    await emptyDataDir
  } catch (err) {
    // A failed first start is not kept, so the next call runs initdb again.
    emptyDataDir = undefined
    throw err
  }

  return (await first).db
}

/** Starts PGlite on a copy of `dataDir`, or runs initdb without one. */
const startPglite = async (dataDir?: Blob) => {
  // Loaded on demand so a SQLite run does not pay for starting PGlite.
  const { PGlite } = await import('@electric-sql/pglite')

  return PGlite.create(dataDir === undefined ? {} : { loadDataDir: dataDir })
}

const startDumpedPglite = async () => {
  const db = await startPglite()
  try {
    return { db, dataDir: await db.dumpDataDir('none') }
  } catch (err) {
    await db.close()
    throw err
  }
}
