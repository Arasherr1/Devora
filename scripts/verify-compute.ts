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
  ENABLE_LSP: 'true',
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
  // Extend the template's HTTP server inside the workspace. A single text
  // frame proves the upgrade reached the fixture, not just the Core proxy.
  const previewProbe = String.raw`
  .once('listening', () => console.log('preview ready'))
  .on('upgrade', (req, socket) => {
    const accept = createHash('sha1')
      .update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
      .digest('base64')
    socket.on('error', () => socket.destroy())
    socket.once('data', () => socket.end())
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n')
    socket.write(Buffer.from([0x81, 2, 79, 75]))
  })
`
  await call(ws + '/files', 'PUT', {
    path: file.path,
    revision: file.revision,
    content:
      "import { createHash } from 'node:crypto'\n" +
      file.content.replace('Hello', 'Welcome') +
      previewProbe,
  })
  assert.match((await git('diff')).output, /Welcome/)
  await git('stage')
  await git('commit', 'Edit greeting')
  assert.match((await git('log')).output, /Edit greeting/)
  const second = await fetch(address + '/api/v1/auth/local', {
    method: 'POST',
    headers: { origin: cfg.STUDIO_ORIGIN },
  })
  assert.equal(second.status, 200)
  const stranger = second.headers.get('set-cookie')!.split(';')[0]
  await second.body?.cancel()
  for (const suffix of ['/lsp?language=typescript', '/terminal?session=' + randomUUID()]) {
    const endpoint = address.replace('http', 'ws') + '/api/v1' + ws + suffix
    for (const [cookie, Origin, status] of [
      [stranger, cfg.STUDIO_ORIGIN, 404],
      [headers.cookie, 'https://untrusted.invalid', 403],
    ] as const) {
      const denied = new WebSocket(endpoint, {
        headers: { cookie, Origin },
        handshakeTimeout: 10000,
      })
      try {
        await assert.rejects(
          once(denied, 'open'),
          new RegExp('Unexpected server response: ' + status),
        )
      } finally {
        denied.terminate()
      }
    }
  }
  console.log('Cross-account and cross-origin terminal and language socket denials passed')
  const lsp = new WebSocket(
    address.replace('http', 'ws') + '/api/v1' + ws + '/lsp?language=typescript',
    { headers: { cookie: headers.cookie, Origin: cfg.STUDIO_ORIGIN } },
  )
  try {
    await once(lsp, 'open', { signal: AbortSignal.timeout(12000) })
    const request = async (message: unknown) => {
      const next = once(lsp, 'message', { signal: AbortSignal.timeout(30000) })
      lsp.send(JSON.stringify(message))
      return JSON.parse((await next)[0].toString())
    }
    assert.equal(
      (await request({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })).result
        .capabilities.textDocumentSync,
      1,
    )
    lsp.send(JSON.stringify({ jsonrpc: '2.0', method: 'initialized', params: {} }))
    const uri = 'file:///workspace/demo.ts'
    const opened = await request({
      jsonrpc: '2.0',
      method: 'textDocument/didOpen',
      params: {
        textDocument: {
          uri,
          text: 'const count: number = "hello"',
          languageId: 'typescript',
          version: 1,
        },
      },
    })
    assert.equal(opened.method, 'textDocument/publishDiagnostics')
    assert.equal(opened.params.diagnostics[0].code, 2322)
    const fixed = await request({
      jsonrpc: '2.0',
      method: 'textDocument/didChange',
      params: {
        textDocument: { uri, version: 2 },
        contentChanges: [{ text: 'const count = 1\ncount.toFixed()' }],
      },
    })
    assert.deepEqual(fixed.params.diagnostics, [])
    const completed = await request({
      jsonrpc: '2.0',
      id: 2,
      method: 'textDocument/completion',
      params: { textDocument: { uri }, position: { line: 1, character: 8 } },
    })
    assert(completed.result.items.some((item: { label: string }) => item.label === 'toFixed'))
    console.log('Authenticated workspace TypeScript diagnostics, changes and completion passed')
  } finally {
    lsp.close()
  }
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
  for (let i = 0; i < 80 && !output.includes('preview ready'); i++) await delay(200)
  assert.match(output, /v24\./)
  assert.match(output, /preview ready/)
  const grant = await call(ws + '/preview', 'POST', { port: 3000 })
  assert.equal(await (await fetch(grant.url)).text(), 'Welcome, Devora!')
  const live = new WebSocket(grant.url.replace('http:', 'ws:') + 'events', {
    origin: 'null',
    handshakeTimeout: 10000,
  })
  try {
    const [message] = await once(live, 'message', { signal: AbortSignal.timeout(15000) })
    assert.equal(message.toString(), 'OK')
    assert.equal(live.readyState, WebSocket.OPEN)
    const signal = AbortSignal.timeout(5000)
    const [, revoked] = await Promise.all([
      once(live, 'close', { signal }),
      fetch(address + '/api/v1' + ws + '/preview/' + grant.id, {
        method: 'DELETE',
        headers,
        signal,
      }),
    ])
    assert.equal(revoked.status, 204)
    assert.equal((await fetch(grant.url)).status, 404)
  } finally {
    live.terminate()
  }
  console.log('Revocation closed an active preview WebSocket and invalidated its HTTP URL')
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
