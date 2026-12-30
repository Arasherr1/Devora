import { copyFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
execFileSync(
  'pnpm',
  [
    '--filter',
    '@devora/web',
    'exec',
    'vite',
    'build',
    '--mode',
    'local-demo',
    '--outDir',
    '../../.devora/space',
    '--emptyOutDir',
  ],
  { stdio: 'inherit' },
)
copyFileSync('infrastructure/space/README.md', '.devora/space/README.md')
copyFileSync('scripts/serve-demo.mjs', '.devora/space/start.mjs')
copyFileSync('infrastructure/space/START-HERE.txt', '.devora/space/START-HERE.txt')
