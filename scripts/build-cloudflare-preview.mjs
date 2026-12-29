// Compatibility entrypoint for the separate, private browser-only build.
import { copyFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
execFileSync(
  'pnpm',
  ['--filter', '@devora/web', 'exec', 'vite', 'build', '--mode', 'private-preview'],
  { stdio: 'inherit' },
)
copyFileSync('scripts/cloudflare-preview-worker.mjs', 'apps/web/dist/_worker.js')
