import { readFileSync, writeFileSync, copyFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
const api = 'apps/web/src/api.ts'
const source = readFileSync(api, 'utf8')
const marker = '  const { body, csrf, method, signal } = options'
if (!source.includes(marker)) throw new Error('API source changed')
writeFileSync(api, "import { previewRequest } from './cloudPreview'\n" + source.replace(marker, "  if (import.meta.env.VITE_DEVORA_CLOUD_PREVIEW === '1') return previewRequest<T>(route, options)\n" + marker))
const i18n = 'apps/web/src/i18n.ts'
let labels = readFileSync(i18n, 'utf8')
for (const [from, to] of [
  ['Local development', 'Browser-only preview'],
  ['Continue locally', 'Open private preview'],
  ['Creates a new account for this browser session.', 'Demo data stays on this device. No real accounts or cloud storage.'],
  ['File storage only', 'Device storage · Preview'],
  ['This local runtime supports files and static previews. Git and terminal require a compute node.', 'Preview only: files stay on this device. Terminal, Git, live preview and AI require the full server.'],
]) {
  if (!labels.includes(from)) throw new Error('Preview label changed')
  labels = labels.replace(from, to)
}
writeFileSync(i18n, labels)
execFileSync('pnpm', ['build'], { stdio: 'inherit', env: { ...process.env, VITE_DEVORA_CLOUD_PREVIEW: '1' } })
copyFileSync('scripts/cloudflare-preview-worker.mjs', 'apps/web/dist/_worker.js')
