import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    setupFiles: ['./src/testing.ts'],
    // PGlite の起動と Graphviz の描画を含むテストがあるため、既定の 5 秒では足りない。
    testTimeout: 30_000,
  },
})
