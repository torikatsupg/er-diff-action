import { posix } from 'node:path'

const collator = new Intl.Collator('en', { numeric: true })

/**
 * Orders by file name with numbers compared as numbers ("2_a.sql" before "10_b.sql"),
 * then by the full path in code unit order, so the result does not depend on the locale.
 */
export const orderFiles = <T extends { path: string }>(files: readonly T[]) =>
  [...files].sort(
    (a, b) =>
      collator.compare(posix.basename(a.path), posix.basename(b.path)) ||
      comparePaths(a.path, b.path),
  )

const comparePaths = (a: string, b: string) => {
  if (a === b) {
    return 0
  }

  return a < b ? -1 : 1
}
