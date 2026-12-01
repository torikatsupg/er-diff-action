import { describe, expect, expectTypeOf, it } from 'vitest'
import { always, identity } from './function.ts'

describe('identity', () => {
  it('returns the value as it is', () => {
    const object = { a: 1 }
    expect(identity(object)).toBe(object)
    expect(identity(3)).toBe(3)
  })

  it('keeps literal types', () => {
    expectTypeOf(identity('a' as const)).toEqualTypeOf<'a'>()
  })
})

describe('always', () => {
  it('ignores its arguments and keeps returning the same reference', () => {
    const object = { a: 1 }
    const fn = always(object)
    expect(fn()).toBe(object)
    expect(fn(1, 'two')).toBe(object)
  })
})
