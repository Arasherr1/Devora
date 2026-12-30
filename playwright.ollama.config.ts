import { defineConfig } from '@playwright/test'
import { existsSync } from 'node:fs'
import { randomUUID } from 'node:crypto'

// Explicit, local-only suite. Run once per capability set, never reuse a server.
const agent = process.env.TEST_OLLAMA_AGENT === '1'
export default defineConfig({
  testDir: './tests/ollama',
  outputDir: './.devora/ollama-results',
  workers: 1,
  timeout: 320000,
  use: {
    baseURL: 'http://localhost:3000',
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    launchOptions:
      !process.env.PLAYWRIGHT_BROWSERS_PATH && existsSync('/usr/bin/chromium')
        ? { executablePath: '/usr/bin/chromium' }
        : {},
  },
  webServer: {
    command: agent ? 'pnpm dev:ollama:agent' : 'pnpm dev:ollama',
    url: 'http://localhost:3000/api/v1/session',
    timeout: 120000,
    reuseExistingServer: false,
    gracefulShutdown: { signal: 'SIGTERM', timeout: 10000 },
    env: { DEVORA_OLLAMA_DATA_DIR: '.devora/ollama-tests/' + randomUUID() },
  },
})
