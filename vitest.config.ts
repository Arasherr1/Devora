import { defineConfig } from 'vitest/config'
export default defineConfig({
  test: { include: ['**/*.test.{ts,tsx}'], testTimeout: 20000, hookTimeout: 30000, maxWorkers: 1 },
})
