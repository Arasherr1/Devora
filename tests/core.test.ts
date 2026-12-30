import { afterAll, beforeAll, expect, test } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { cloud } from '../apps/api/src/cloud.ts'
import { runtime } from '../apps/api/src/runtime.ts'
import { build } from '../apps/api/src/app.ts'
import { connect, migrate, type Database } from '../apps/api/src/db.ts'
import { config } from '../apps/api/src/config.ts'
import { setTimeout as delay } from 'node:timers/promises'
import { randomUUID } from 'node:crypto'
import { WebSocket } from 'ws'

const env = {
  NODE_ENV: 'test',
  ENABLE_LOCAL_AUTH: 'true',
  ENABLE_MOCK_AI: 'true',
  ENABLE_PREVIEW: 'true',
  LOCAL_PREVIEW_PORT: '4211',
  CAPACITY_CORES: '2',
  CAPACITY_MB: '4096',
}
const cfg = config(env)
const origin = cfg.STUDIO_ORIGIN
let core: Awaited<ReturnType<typeof build>>
let db: Database
let path: string
const url = process.env.TEST_DATABASE_URL
let listener: string
const accounts: string[] = []

beforeAll(async () => {
  path = await mkdtemp('.test-db-')
  await migrate(url, path)
  await migrate(url, path)
  db = await connect(url, path)
  core = await build(cfg, db)
  listener = await core.app.listen({ host: '127.0.0.1', port: 0 })
}, 60000)
afterAll(async () => {
  await core?.app.close()
  if (db) {
    for (const id of accounts) {
      await db.query('DELETE FROM workspaces WHERE user_id=$1', [id])
      await db.query('DELETE FROM users WHERE id=$1', [id])
    }
    await db.close()
  }
  if (path) await rm(path, { recursive: true, force: true })
})
async function account() {
  const login = await core.app.inject({
    method: 'POST',
    url: '/api/v1/auth/local',
    headers: { origin },
  })
  expect(login.statusCode).toBe(200)
  const cookie = 'devora=' + login.cookies[0].value
  expect(login.cookies[0].httpOnly).toBe(true)
  const session = (await core.app.inject({ url: '/api/v1/session', headers: { cookie } })).json()
  accounts.push(session.user.id)
  const call = async (
    endpoint: string,
    method: 'POST' | 'PUT' | 'GET' | 'PATCH' | 'DELETE' = 'GET',
    payload?: Record<string, unknown>,
    extra?: Record<string, string>,
  ) =>
    core.app.inject({
      method,
      url: '/api/v1' + endpoint,
      payload,
      headers: { origin, cookie, 'x-csrf-token': session.csrf, ...extra },
    })
  return { id: session.user.id, cookie, call }
}
test('configuration fails closed on public use, partial OAuth and compute settings', () => {
  expect(() => config({ NODE_ENV: 'production' })).toThrow()
  expect(() => config({ ...env, STUDIO_ORIGIN: 'https://example.org' })).toThrow()
  expect(() => config({ ...env, RUNTIME: 'docker' })).toThrow()
  expect(() => config({ ...env, GITHUB_CLIENT_ID: 'id' })).toThrow()
})
test('only explicit, complete local Ollama settings are accepted', () => {
  const local = {
    DEVORA_OLLAMA_MODE: 'chat',
    DEVORA_OLLAMA_PORT: '15443',
    DEVORA_OLLAMA_TOKEN: 'a'.repeat(64),
  }
  expect(config(local).DEVORA_OLLAMA_MODE).toBe('chat')
  expect(config({ ...local, DEVORA_OLLAMA_MODE: 'agent' }).ENABLE_MOCK_AI).toBe(false)
  for (const invalid of [
    { DEVORA_OLLAMA_TOKEN: undefined },
    { DEVORA_OLLAMA_MODE: undefined },
    { DEVORA_OLLAMA_PORT: '0' },
    { DEVORA_OLLAMA_MODE: 'auto' },
    { ENABLE_MOCK_AI: 'true' },
    { STUDIO_ORIGIN: 'https://example.org' },
    { NODE_TLS_REJECT_UNAUTHORIZED: '0' },
    { NODE_USE_ENV_PROXY: '1' },
    { RUNTIME: 'docker', COMPUTE_TOKEN: 'b'.repeat(32) },
  ])
    expect(() => config({ ...local, ...invalid })).toThrow()
})
test('anonymous, forged session, missing CSRF, wrong origin and revoked sessions are rejected', async () => {
  expect(
    (await core.app.inject({ url: '/api/v1/workspaces', headers: { cookie: 'devora=invalid' } }))
      .statusCode,
  ).toBe(401)
  const { call } = await account()
  expect(
    (await call('/workspaces', 'POST', { name: 'test' }, { 'x-csrf-token': '' })).statusCode,
  ).toBe(403)
  expect(
    (await call('/logout', 'POST', undefined, { origin: 'https://untrusted.example' })).statusCode,
  ).toBe(403)
  expect((await call('/session', 'PATCH', { role: 'admin' })).statusCode).toBe(400)
  expect(
    (await call('/session', 'PATCH', { name: 'Tester', theme: 'light' })).json().user.name,
  ).toBe('Tester')
  const devices = (await call('/sessions')).json().sessions
  expect(devices).toHaveLength(1)
  await call('/sessions/' + devices[0].id, 'DELETE')
  expect((await call('/workspaces')).statusCode).toBe(401)
})
test('versioned API, idempotent create, tenant isolation including preview and agent, stale revisions', async () => {
  const { call, cookie, id: owner } = await account()
  const other = await account()
  const { paths } = (await call('/openapi.json')).json()
  expect(paths['/api/v1/workspaces'].post).toBeTruthy()
  const spec = '/api/v1/workspaces/{id}/preview'
  expect(paths[spec].post.responses[200].content['application/json'].schema.required).toEqual([
    'id',
    'url',
    'expires',
  ])
  expect(paths[spec + '/{ticketId}'].delete.responses[204]).toBeDefined()
  const create = () =>
    call(
      '/workspaces',
      'POST',
      { name: 'My site', template: 'static', profile: 'small' },
      { 'idempotency-key': 'request-one' },
    )
  const first = await create()
  expect(first.statusCode).toBe(202)
  const id = first.json().id
  expect((await create()).json().id).toBe(id)
  expect(
    (await call('/workspaces', 'POST', { name: 'Other' }, { 'idempotency-key': 'request-one' }))
      .statusCode,
  ).toBe(409)
  expect(
    (await call('/workspaces', 'POST', { name: 'Oversized', profile: 'large' })).statusCode,
  ).toBe(409)
  await core.manager.schedule()
  const ws = '/workspaces/' + id
  expect((await call(ws)).json().state).toBe('running')
  expect((await call('/usage')).json()).toMatchObject({
    active: 1,
    limit: 2,
    cores: 1,
    memoryMb: 2048,
    reservedDiskMb: 16,
  })
  expect((await other.call('/usage')).json()).toMatchObject({
    active: 0,
    storageBytes: 0,
    reservedDiskMb: 0,
  })
  expect((await call('/usage')).json().storageBytes).toBeGreaterThan(0)
  expect((await call(ws + '/events')).json().events.map((e: { state: string }) => e.state)).toEqual(
    ['queued', 'provisioning', 'running'],
  )
  for (const route of ['', '/events', '/files', '/search?q=Hello', '/intelligence']) {
    expect((await other.call(ws + route)).statusCode).toBe(404)
  }
  expect((await other.call(ws + '/preview', 'POST', { port: 3000 })).statusCode).toBe(404)
  expect((await other.call(ws + '/stop', 'POST')).statusCode).toBe(404)
  expect((await other.call(ws, 'DELETE', { name: 'My site' })).statusCode).toBe(404)
  expect((await call(ws + '/git', 'POST', { action: 'status' })).statusCode).toBe(503)
  const socket = new WebSocket(
    listener.replace('http', 'ws') + '/api/v1' + ws + '/terminal?session=' + randomUUID(),
    { headers: { cookie, Origin: 'https://untrusted.example' } },
  )
  const status = await new Promise((resolve) =>
    socket.on('unexpected-response', (_req, res) => {
      res.resume()
      resolve(res.statusCode)
    }),
  )
  expect(status).toBe(403)
  for (const path of ['../x', '/absolute', 'a//b', 'a/./b', 'a\\b', '.git/config', 'folder/..']) {
    expect(
      (await call(ws + '/files', 'PUT', { path, content: 'oops', revision: null })).statusCode,
    ).toBe(400)
  }
  const file = (await call(ws + '/files?path=index.html')).json()
  expect(file.content).toContain('Hello')
  const write = { ...file, content: '<h1>Saved</h1>' }
  expect((await other.call(ws + '/files', 'PUT', write)).statusCode).toBe(404)
  const raced = await Promise.all([
    call(ws + '/files', 'PUT', write),
    call(ws + '/files', 'PUT', write),
  ])
  expect(raced.map((r) => r.statusCode).sort()).toEqual([200, 409])
  expect((await call(ws + '/search?q=Saved')).json().matches[0].path).toBe('index.html')
  expect((await call('/session')).json().previewPort).toBe(4211)
  for (const port of [80, 65536]) {
    expect((await call(ws + '/preview', 'POST', { port })).statusCode).toBe(400)
  }
  expect((await call(ws + '/preview/not-a-uuid', 'DELETE')).statusCode).toBe(400)
  const grant = (await call(ws + '/preview', 'POST', { port: 3000 })).json()
  const close = ws + '/preview/' + grant.id
  expect((await other.call(close, 'DELETE')).statusCode).toBe(404)
  expect((await call(close, 'DELETE', undefined, { 'x-csrf-token': '' })).statusCode).toBe(403)
  expect((await fetch(grant.url)).status).toBe(200)
  expect((await call(close, 'DELETE')).statusCode).toBe(204)
  expect((await call(close, 'DELETE')).statusCode).toBe(204)
  expect((await fetch(grant.url)).status).toBe(404)
  const preview = (await call(ws + '/preview', 'POST', { port: 3000 })).json().url
  const rendered = await fetch(preview)
  expect(await rendered.text()).toBe(write.content)
  expect(rendered.headers.get('content-security-policy')).toContain('sandbox')
  expect((await fetch('http://127.0.0.1:4211/invalid/')).status).toBe(404)
  const tasks = ws + '/intelligence'
  const task = (
    await call(tasks, 'POST', {
      mode: 'auto',
      intent: 'agent',
      file: 'index.html',
      prompt: 'Replace "Saved" with "Reviewed"',
    })
  ).json()
  const route = tasks + '/' + task.id
  for (let i = 0; i < 30 && (await call(route)).json().state !== 'awaiting_approval'; i++)
    await delay(30)
  expect((await call(route)).json().state).toBe('awaiting_approval')
  expect((await other.call(route + '/approve', 'POST')).statusCode).toBe(404)
  await call(route + '/approve', 'POST')
  expect((await call(ws + '/files?path=index.html')).json().content).toContain('Reviewed')
  await call(route + '/restore', 'POST')
  expect((await call(ws + '/files?path=index.html')).json().content).toBe(write.content)
  expect((await call('/account', 'DELETE', { confirm: 'DELETE' })).statusCode).toBe(409)
  await call(ws + '/suspend', 'POST')
  expect((await fetch(preview)).status).toBe(404)
  expect((await call(ws + '/files')).statusCode).toBe(409)
  expect((await call('/usage')).json()).toMatchObject({ active: 0, cores: 0, reservedDiskMb: 16 })
  const limited = cloud(db, { ...cfg, CAPACITY_STORAGE_MB: 16 }, runtime(db, cfg))
  await expect(
    limited.create(other.id, { name: 'no space', profile: 'small', template: 'blank' }),
  ).rejects.toMatchObject({ statusCode: 409 })
  await call(ws + '/resume', 'POST')
  await core.manager.schedule()
  expect((await call(ws + '/files?path=index.html')).json().content).toBe(write.content)
  expect((await fetch(preview)).status).toBe(404)
  const fresh = (await call(ws + '/preview', 'POST', { port: 3000 })).json().url
  const burst = await Promise.all(
    Array.from({ length: 8 }, () => call(ws + '/preview', 'POST', { port: 3000 })),
  )
  expect(burst.filter((r) => r.statusCode === 200)).toHaveLength(7)
  expect(burst.filter((r) => r.statusCode === 429)).toHaveLength(1)
  expect((await fetch(fresh)).status).toBe(200)
  await call('/logout', 'POST')
  expect((await fetch(fresh)).status).toBe(404)
  expect((await fetch(preview)).status).toBe(404)
  await other.call('/account', 'DELETE', { confirm: 'DELETE' })
  expect((await other.call('/workspaces')).statusCode).toBe(401)
  await core.manager.operate(owner, id, 'delete', 'My site')
})
test('transactional directory operations and idle suspension retain files', async () => {
  const { call, id } = await account()
  const ws = (await call('/workspaces', 'POST', { name: 'Files' })).json()
  await core.manager.schedule()
  const route = '/workspaces/' + ws.id + '/files'
  expect((await call(route, 'POST', { action: 'mkdir', path: 'src' })).statusCode).toBe(200)
  const data = { path: 'src/a', content: 'test', revision: null }
  await call(route, 'PUT', data)
  expect((await call(route, 'POST', { action: 'delete', path: 'src' })).statusCode).toBe(409)
  expect((await call(route, 'POST', { action: 'copy', path: 'src', to: 'copy' })).statusCode).toBe(
    200,
  )
  expect(
    (await call(route, 'POST', { action: 'rename', path: 'copy', to: 'dst' })).statusCode,
  ).toBe(200)
  expect((await call(route + '?path=dst/a')).json().content).toBe('test')
  const context = '/workspaces/' + ws.id + '/intelligence/context'
  expect(
    (await call(context + '?offset=1')).json().entries.map((entry: { name: string }) => entry.name),
  ).toEqual(['src'])
  expect((await call(context + '?offset=2')).json().entries).toEqual([])
  await db.query("UPDATE workspaces SET last_active=now()-interval '1 hour' WHERE id=$1", [ws.id])
  await core.manager.expire()
  expect((await core.manager.owned(id, ws.id, false)).state).toBe('suspended')
  expect((await call('/workspaces/' + ws.id, 'DELETE', { name: 'other' })).statusCode).toBe(400)
  expect((await call('/workspaces/' + ws.id, 'DELETE', { name: 'Files' })).statusCode).toBe(200)
})
test('capacity, fair scheduling, cancelled requests, and restart reconciliation', async () => {
  const a = await account(),
    b = await account()
  const create = async (user: string, name: string) =>
    String((await core.manager.create(user, { name, template: 'blank', profile: 'small' })).id)
  const first = await create(a.id, 'one'),
    second = await create(a.id, 'two'),
    third = await create(b.id, 'three')
  await Promise.all([core.manager.schedule(), core.manager.schedule()])
  expect((await core.manager.owned(a.id, first, false)).state).toBe('running')
  expect((await core.manager.owned(b.id, third, false)).state).toBe('running')
  expect((await core.manager.owned(a.id, second, false)).state).toBe('queued')
  await core.manager.operate(a.id, second, 'stop')
  await db.query("UPDATE workspaces SET state='provisioning' WHERE id=$1", [first])
  await core.manager.recover()
  expect((await core.manager.owned(a.id, first, false)).reserved).toBe(false)
  expect((await core.manager.owned(a.id, second, false)).state).toBe('stopped')
})

test('admin scope cannot be self-granted, content is withheld and controls are audited', async () => {
  const admin = await account()
  const guest = await account()
  expect((await guest.call('/admin')).statusCode).toBe(403)
  expect((await guest.call('/admin/metrics')).statusCode).toBe(403)
  expect((await guest.call('/admin', 'PATCH', { draining: true })).statusCode).toBe(403)
  await db.query("UPDATE users SET role='admin' WHERE id=$1", [admin.id])
  const row = await core.manager.create(guest.id, {
    name: 'Ops',
    profile: 'small',
    template: 'node',
  })
  await core.manager.schedule()
  expect(
    (await admin.call('/admin')).json().workspaces.some((w: { id: string }) => w.id === row.id),
  ).toBe(true)
  expect((await admin.call('/workspaces/' + row.id + '/files')).statusCode).toBe(404)
  const metrics = (await admin.call('/admin/metrics')).body
  expect(metrics).toContain('devora_queue_depth')
  expect(metrics).toContain('devora_http_duration_seconds_bucket{le="0.3"}')
  expect(metrics).toContain('devora_reserved_storage_mib')
  expect(metrics).not.toContain(guest.id)
  expect((await admin.call('/admin', 'PATCH', { draining: true })).statusCode).toBe(200)
  expect((await guest.call('/workspaces', 'POST', { name: 'Rejected' })).statusCode).toBe(503)
  await admin.call('/admin', 'PATCH', { draining: false })
  expect(
    (await admin.call('/admin/workspaces/' + row.id + '/stop', 'POST', { confirm: 'bad' }))
      .statusCode,
  ).toBe(400)
  expect(
    (await admin.call('/admin/workspaces/' + row.id + '/stop', 'POST', { confirm: 'STOP' }))
      .statusCode,
  ).toBe(200)
  expect(
    (await admin.call('/admin/users/' + guest.id, 'PATCH', { suspended: true })).statusCode,
  ).toBe(200)
  expect((await guest.call('/session')).json().user).toBeNull()
  expect((await admin.call('/admin')).body).toContain('admin.suspend')
})
