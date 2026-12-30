import { defineConfig } from '@playwright/test'
import { existsSync } from 'node:fs'
export default defineConfig({
  testDir: './apps/web/e2e',
  timeout: 60000,
  workers: 1,
  use: {
    baseURL: 'http://localhost:3000',
    launchOptions:
      !process.env.PLAYWRIGHT_BROWSERS_PATH && existsSync('/usr/bin/chromium')
        ? { executablePath: '/usr/bin/chromium' }
        : {},
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'pnpm dev',
    url: 'http://localhost:3000/api/v1/session',
    reuseExistingServer: !process.env.CI,
    timeout: 120000,
    env: { DATA_DIR: process.env.DEVORA_E2E_DATA_DIR ?? '.devora/playwright' },
  },
})
