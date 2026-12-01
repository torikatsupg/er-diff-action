import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DIALECT } from '../schema/const.ts'
import { readInputs } from './inputs.ts'

// @actions/core reads each input from the environment variable INPUT_<NAME>.
const INPUT_PREFIX = 'INPUT_'

const setInputs = (inputs: Record<string, string>) => {
  for (const [name, value] of Object.entries(inputs)) {
    process.env[`${INPUT_PREFIX}${name.toUpperCase()}`] = value
  }
}

describe('readInputs', () => {
  beforeEach(() => {
    // action.yml supplies the default of collapse-columns; getBooleanInput refuses an empty value.
    setInputs({ migrations: 'db/*.sql', 'github-token': 'token', 'collapse-columns': 'true' })
  })

  afterEach(() => {
    for (const name of Object.keys(process.env).filter((n) => n.startsWith(INPUT_PREFIX))) {
      delete process.env[name]
    }
  })

  it('fills in the defaults', () => {
    expect(readInputs()).toEqual({
      dialect: DIALECT.SQLITE,
      include: ['db/*.sql'],
      exclude: [],
      order: 'numeric',
      scope: 'related',
      maxTables: 40,
      retentionDays: 7,
      collapse: true,
      id: 'default',
      token: 'token',
    })
  })

  it('splits lists by line and by comma', () => {
    setInputs({ migrations: 'a/*.sql, b/*.sql\nc/*.sql', exclude: '*.down.sql' })

    expect(readInputs().include).toEqual(['a/*.sql', 'b/*.sql', 'c/*.sql'])
    expect(readInputs().exclude).toEqual(['*.down.sql'])
  })

  it('reads the choices and the numbers it is given', () => {
    setInputs({
      dialect: 'postgres',
      order: 'lexical',
      scope: 'all',
      'collapse-columns': 'false',
      'max-tables': '5',
    })

    expect(readInputs()).toMatchObject({
      dialect: DIALECT.POSTGRES,
      order: 'lexical',
      scope: 'all',
      collapse: false,
      maxTables: 5,
    })
  })

  it('refuses a collapse-columns that is not true or false', () => {
    setInputs({ 'collapse-columns': 'yes' })

    expect(() => readInputs()).toThrow('collapse-columns')
  })

  it('names the input and the allowed values when a choice is wrong', () => {
    setInputs({ dialect: 'mysql' })

    expect(() => readInputs()).toThrow('dialect must be one of sqlite, postgres (got "mysql").')
  })

  it('refuses a number that is not a positive integer', () => {
    setInputs({ 'max-tables': '0' })
    expect(() => readInputs()).toThrow('max-tables must be a positive integer (got "0").')

    setInputs({ 'max-tables': '1.5' })
    expect(() => readInputs()).toThrow('max-tables must be a positive integer')
  })

  it('refuses an empty migrations list and an id that would break the marker', () => {
    setInputs({ migrations: ' ' })
    expect(() => readInputs()).toThrow('migrations must list at least one file pattern')

    setInputs({ migrations: 'db/*.sql', id: 'a b' })
    expect(() => readInputs()).toThrow('id may only contain')
  })

  it('image-ref/AC-18 refuses an id with "..", which a git ref name cannot contain', () => {
    setInputs({ id: 'a..b' })

    expect(() => readInputs()).toThrow('id may only contain')
  })
})
