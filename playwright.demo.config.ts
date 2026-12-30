import { defineConfig } from '@playwright/test'
import { existsSync } from 'node:fs'
const url = 'http://127.0.0.1:7860'
export default defineConfig({
  testDir: './tests/demo',
  outputDir: './.devora/demo-results',
  timeout: 60000,
  workers: 1,
  use: {
    baseURL: url,
    launchOptions:
      !process.env.PLAYWRIGHT_BROWSERS_PATH && existsSync('/usr/bin/chromium')
        ? { executablePath: '/usr/bin/chromium' }
        : {},
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  },
  webServer: { command: 'node .devora/space/start.mjs', url },
})
