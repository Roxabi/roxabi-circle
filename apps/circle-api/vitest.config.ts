import { defineConfig } from 'vitest/config'
import { makeCoverage } from '../../packages/config/vitest-coverage.mts'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    coverage: makeCoverage('circle-api', {
      statements: 63,
      branches: 60,
      functions: 64,
      lines: 65,
    }),
  },
})
