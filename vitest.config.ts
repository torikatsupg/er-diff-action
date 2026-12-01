import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    setupFiles: ['./src/testing.ts'],
    // Some tests start PGlite and draw with Graphviz, which takes longer than the default 5 seconds.
    testTimeout: 30_000,
  },
})
