import * as core from '@actions/core'
import { MARKER_ID } from '../comment/const.ts'
import { DIRECTION, EDGE_STYLE, SCOPE } from '../diagram/const.ts'
import { ORDER } from '../git/const.ts'
import { DIALECT } from '../schema/const.ts'
import { BOOLEAN_INPUT, INPUT_DEFAULT } from './const.ts'
import type { Inputs } from './type.ts'

/** Reads and checks the inputs; throws with a message that names the input. */
export const readInputs = (): Inputs => {
  const include = readList('migrations')
  if (include.length === 0) {
    throw new Error('migrations must list at least one file pattern, e.g. db/migrations/*.sql')
  }
  const id = core.getInput('id') || INPUT_DEFAULT.ID
  if (!MARKER_ID.test(id)) {
    throw new Error('id may only contain letters, digits, ".", "_" and "-".')
  }

  return {
    dialect: readChoice('dialect', DIALECT, DIALECT.SQLITE),
    include,
    exclude: readList('exclude'),
    order: readChoice('order', ORDER, ORDER.NUMERIC),
    scope: readChoice('scope', SCOPE, SCOPE.RELATED),
    maxTables: readPositive('max-tables', INPUT_DEFAULT.MAX_TABLES),
    maxPixels: readPositive('max-pixels', INPUT_DEFAULT.MAX_PIXELS),
    retentionDays: readPositive('retention-days', INPUT_DEFAULT.RETENTION_DAYS),
    edgeStyle: readChoice('edge-style', EDGE_STYLE, EDGE_STYLE.ORTHO),
    direction: readChoice('direction', DIRECTION, DIRECTION.VERTICAL),
    collapse:
      readChoice('collapse-columns', BOOLEAN_INPUT, BOOLEAN_INPUT.TRUE) === BOOLEAN_INPUT.TRUE,
    id,
    token: core.getInput('github-token', { required: true }),
  }
}

/** The value of an input that must be one of the values of a const object. */
const readChoice = <T extends string>(name: string, choices: Record<string, T>, fallback: T) => {
  const value = core.getInput(name) || fallback
  const choice = Object.values(choices).find((candidate) => candidate === value)
  if (choice === undefined) {
    throw new Error(`${name} must be one of ${Object.values(choices).join(', ')} (got "${value}").`)
  }

  return choice
}

const readPositive = (name: string, fallback: string) => {
  const value = core.getInput(name) || fallback
  const number = Number(value)
  if (!Number.isInteger(number) || number < 1) {
    throw new Error(`${name} must be a positive integer (got "${value}").`)
  }

  return number
}

/** One item per line or separated by commas. */
const readList = (name: string) =>
  core
    .getMultilineInput(name)
    .flatMap((line) => line.split(','))
    .map((item) => item.trim())
    .filter(Boolean)
