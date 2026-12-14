import { defineConfig } from 'vitest/config'
import { makeCoverage } from '../../packages/config/vitest-coverage.mts'
import { ciMaxWorkers } from '../../packages/config/vitest-workers.mts'

export default defineConfig({
  test: {
    maxWorkers: ciMaxWorkers,
    environment: 'happy-dom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    // Shell flows run through the real router and providers; the browser entry stays unexercised.
    coverage: makeCoverage('starter-web-shell', {
      statements: 85,
      lines: 85,
      branches: 70,
      functions: 85,
    }),
  },
})
