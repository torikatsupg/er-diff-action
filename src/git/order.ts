import { DIGIT_OR_NON_DIGIT_RUN, ORDER, STARTS_WITH_DIGIT } from './const.ts'
import { getBaseName } from './path.ts'
import type { Order } from './type.ts'

/**
 * Orders migration files: by file name (numbers compared as numbers, or plain
 * code unit order), then by full path.
 */
export const orderFiles = <T extends { path: string }>(files: readonly T[], order: Order) => {
  const compareNames = order === ORDER.NUMERIC ? compareNumeric : compareLexical

  return [...files].sort(
    (a, b) =>
      compareNames(getBaseName(a.path), getBaseName(b.path)) || compareLexical(a.path, b.path),
  )
}

const compareLexical = (a: string, b: string) => {
  if (a < b) {
    return -1
  }

  return a > b ? 1 : 0
}

/**
 * Compares file names so that numbers inside them compare as numbers
 * ("2_a.sql" before "10_b.sql"); other characters compare by code unit.
 */
const compareNumeric = (a: string, b: string) => {
  const partsA = a.match(DIGIT_OR_NON_DIGIT_RUN) ?? []
  const partsB = b.match(DIGIT_OR_NON_DIGIT_RUN) ?? []
  const shared = Math.min(partsA.length, partsB.length)
  for (let i = 0; i < shared; i++) {
    const result = compareParts(partsA[i] ?? '', partsB[i] ?? '')
    // A part that differs decides the order; 0 means the parts are equal.
    if (result) {
      return result
    }
  }

  return partsA.length - partsB.length
}

const compareParts = (x: string, y: string) => {
  if (x === y) {
    return 0
  }
  if (STARTS_WITH_DIGIT.test(x) && STARTS_WITH_DIGIT.test(y)) {
    const numberX = BigInt(x)
    const numberY = BigInt(y)
    if (numberX !== numberY) {
      return numberX < numberY ? -1 : 1
    }

    // The same value with a different width: the wider one ("01") comes first, so the order is stable.
    return x.length < y.length ? 1 : -1
  }

  return x < y ? -1 : 1
}
