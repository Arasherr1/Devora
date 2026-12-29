import { spawn } from 'node:child_process'
import { start } from '../apps/api/src/main.ts'
// Explicitly opt into disposable local sessions and offline Intelligence for pnpm dev.
for (const key of ['ENABLE_LOCAL_AUTH', 'ENABLE_MOCK_AI', 'ENABLE_PREVIEW'])
  process.env[key] ??= 'true'
const close = await start()
const web = spawn('pnpm', ['--filter', '@devora/web', 'dev'], {
  stdio: 'inherit',
  env: { PATH: process.env.PATH, HOME: process.env.HOME },
})
web.on('exit', () => void close())
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => web.kill(signal))
