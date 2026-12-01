import { afterEach, beforeEach, vi } from 'vitest'

// Unexpected console.warn / console.error fail the test that printed them, so
// warnings do not pile up unread (docs/coding-standards.md §7). A test that
// expects one spies on console itself.
const unexpected = new Array<string>()

beforeEach(() => {
  unexpected.length = 0
  for (const level of ['warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      unexpected.push(`console.${level}: ${args.map(String).join(' ')}`)
    })
  }
})

afterEach(() => {
  vi.restoreAllMocks()
  if (unexpected.length > 0) {
    throw new Error(`Unexpected console output:\n${unexpected.join('\n')}`)
  }
})
