// Requires an explicitly configured disposable trusted-local node. Never accepts user commands.
import { strict as assert } from 'node:assert'
import { mkdtemp, rm } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { WebSocket } from 'ws'
import { build } from '../apps/api/src/app.ts'
import { connect, migrate } from '../apps/api/src/db.ts'
import { config } from '../apps/api/src/config.ts'

const cfg = config({
  NODE_ENV: 'test',
  ENABLE_LOCAL_AUTH: 'true',
  ENABLE_MOCK_AI: 'true',
  RUNTIME: 'docker',
  ENABLE_PREVIEW: 'true',
  LOCAL_PREVIEW_PORT: '4212',
  COMPUTE_TOKEN: process.env.COMPUTE_TOKEN,
})
const path = await mkdtemp('.test-db-')
await migrate(undefined, path)
const db = await connect(undefined, path)
const { app, manager } = await build(cfg, db)
const address = await app.listen({ host: '127.0.0.1', port: 0 })
const headers: Record<string, string> = { origin: cfg.STUDIO_ORIGIN }
async function call(route: string, method = 'GET', body?: unknown) {
  const r = await fetch(address + '/api/v1' + route, {
    method,
    headers: body ? { ...headers, 'Content-Type': 'application/json' } : headers,
    body: body ? JSON.stringify(body) : undefined,
  })
  if (r.headers.has('set-cookie')) headers.cookie = r.headers.get('set-cookie')!.split(';')[0]
  const json = await r.json()
  assert(r.ok, route + ' ' + JSON.stringify(json))
  return json
}
let ws = ''
let socket: WebSocket | undefined
try {
  await call('/auth/local', 'POST')
  headers['x-csrf-token'] = (await call('/session')).csrf
  const created = await call('/workspaces', 'POST', {
    name: 'Fixture',
    profile: 'small',
    template: 'node',
  })
  ws = '/workspaces/' + created.id
  await manager.schedule()
  const status = await call(ws)
  assert.equal(status.state, 'running', status.error)
  console.log('Authenticated, created and started Node fixture')
  const git = async (action: string, message?: string) =>
    call(ws + '/git', 'POST', { action, message })
  await git('init')
  await git('stage')
  await git('commit', 'Initial source')
  const file = await call(ws + '/files?path=index.js')
  await call(ws + '/files', 'PUT', {
    path: file.path,
    revision: file.revision,
    content: file.content.replace('Hello', 'Welcome'),
  })
  assert.match((await git('diff')).output, /Welcome/)
  await git('stage')
  await git('commit', 'Edit greeting')
  assert.match((await git('log')).output, /Edit greeting/)
  console.log('CAS write, Git diff, stage, commit and history passed')
  socket = new WebSocket(
    address.replace('http', 'ws') + '/api/v1' + ws + '/terminal?session=' + randomUUID(),
    { headers: { cookie: headers.cookie, Origin: cfg.STUDIO_ORIGIN } },
  )
  let output = ''
  socket.on('message', (msg) => {
    output += JSON.parse(msg.toString()).data ?? ''
  })
  await once(socket, 'open', { signal: AbortSignal.timeout(12000) })
  socket.send(JSON.stringify({ type: 'resize', cols: 96, rows: 30 }))
  socket.send(JSON.stringify({ type: 'input', data: 'node --version && node index.js\r' }))
  for (let i = 0; i < 80 && !/v24\./.test(output); i++) await delay(200)
  assert.match(output, /v24\./)
  await delay(600)
  const { url } = await call(ws + '/preview', 'POST', { port: 3000 })
  const page = await fetch(url)
  assert.equal(await page.text(), 'Welcome, Devora!')
  socket.close()
  console.log('WebSocket PTY command, dev server and authenticated HTTP preview passed')
  const agent = ws + '/intelligence'
  const task = await call(agent, 'POST', {
    mode: 'auto',
    intent: 'agent',
    file: 'index.js',
    prompt: 'Replace "Welcome" with "Greetings"',
  })
  const route = agent + '/' + task.id
  for (let i = 0; i < 80 && (await call(route)).state !== 'awaiting_approval'; i++) await delay(200)
  assert.equal((await call(route)).state, 'awaiting_approval')
  await call(route + '/approve', 'POST')
  assert.equal((await call(route)).state, 'completed')
  await call(ws + '/suspend', 'POST')
  assert.equal((await fetch(url)).status, 404)
  await call(ws + '/resume', 'POST')
  await manager.schedule()
  assert.match((await call(ws + '/files?path=index.js')).content, /Greetings/)
  console.log('Reviewed offline patch, suspend, preview denial and resume persistence passed')
} finally {
  socket?.terminate()
  try {
    if (ws) await call(ws, 'DELETE', { name: 'Fixture' })
  } finally {
    await app.close()
    await db.close()
    await rm(path, { recursive: true, force: true })
  }
}
