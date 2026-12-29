// Synthetic single-process test. No external DB, runtime, model or customer data.
import { mkdtemp, rm } from 'node:fs/promises'
import { strict as assert } from 'node:assert'
import { createHash, randomUUID } from 'node:crypto'
import { build } from '../apps/api/src/app.ts'
import { config } from '../apps/api/src/config.ts'
import { connect, migrate } from '../apps/api/src/db.ts'
const path = await mkdtemp('.test-db-')
await migrate(undefined, path)
const db = await connect(undefined, path)
const cfg = config({
  NODE_ENV: 'test',
  CAPACITY_CORES: '80',
  CAPACITY_MB: '163840',
  ENABLE_MOCK_AI: 'true',
})
const { app, manager } = await build(cfg, db)
await app.ready()
const cpu = process.cpuUsage()
const t0 = performance.now()
const hash = (s: string) => createHash('sha256').update(s).digest('base64url')
try {
  const people = Array.from({ length: 200 }, () => ({ id: randomUUID(), token: randomUUID() }))
  await db.transaction(async (q) => {
    for (const p of people) {
      await q.query("INSERT INTO users(id,name) VALUES ($1,'Fixture')", [p.id])
      await q.query(
        "INSERT INTO sessions(user_id,digest,device,expires_at) VALUES ($1,$2,'fixture',now()+interval '10 minutes')",
        [p.id, hash(p.token)],
      )
    }
  })
  const clients = people.slice(0, 50)
  const burst = performance.now()
  const spaces = await Promise.all(
    clients.map((p) =>
      manager.create(p.id, { name: 'load', template: 'static', profile: 'standard' }),
    ),
  )
  await manager.schedule()
  const startup = performance.now() - burst
  const summary = () =>
    db
      .query<{ state: string; n: number }>(
        'SELECT state,count(*)::int n FROM workspaces GROUP BY state ORDER BY state',
      )
      .then((r) => r.rows)
  const states = await summary()
  assert.deepEqual(states, [
    { state: 'queued', n: 10 },
    { state: 'running', n: 40 },
  ])
  let failures = 0,
    bytes = 0
  const latencies: number[] = []
  const call = async (i: number, url: string, payload?: Record<string, unknown>) => {
    const t = performance.now(),
      p = clients[i]
    const result = await app.inject({
      url: '/api/v1/workspaces' + url,
      method: payload ? 'POST' : 'GET',
      payload,
      headers: {
        origin: cfg.STUDIO_ORIGIN,
        cookie: 'devora=' + p.token,
        'x-csrf-token': hash('csrf:' + p.token),
      },
    })
    bytes += result.rawPayload.length
    if (!payload) latencies.push(performance.now() - t)
    if (result.statusCode >= 400 && result.statusCode !== 429) failures++
    return result.statusCode
  }
  for (let n = 0; n < 4; n++) await Promise.all(clients.map((_, i) => call(i, '')))
  const assigned = await db.query<{ id: string }>("SELECT id FROM workspaces WHERE state='running'")
  const running = spaces.flatMap((w, i) => (assigned.rows.some((a) => w.id === a.id) ? [i] : []))
  await Promise.all(running.map((i) => call(i, '/' + spaces[i].id + '/files?path=index.html')))
  const ai = await Promise.all(
    running
      .slice(0, 15)
      .map((i) =>
        call(i, '/' + spaces[i].id + '/intelligence', {
          mode: 'auto',
          intent: 'chat',
          prompt: 'Summary',
          file: 'index.html',
        }),
      ),
  )
  assert.equal(failures, 0)
  const accepted = ai.filter((s) => s === 202).length
  assert.equal(accepted + ai.filter((s) => s === 429).length, 15)
  await db.query("UPDATE workspaces SET state='provisioning' WHERE id=$1", [spaces[running[0]].id])
  await manager.recover()
  await manager.schedule()
  const recovered = await summary()
  assert.equal(recovered.find((s) => s.state === 'running')?.n, 40)
  latencies.sort((a, b) => a - b)
  const used = process.cpuUsage(cpu)
  console.log(
    JSON.stringify(
      {
        kind: 'PGlite in-process simulation',
        accounts: 200,
        clients: 50,
        states,
        startupMs: Math.round(startup),
        getRequests: latencies.length,
        p95Ms: Math.round(latencies[Math.ceil(latencies.length * 0.95) - 1]),
        failures,
        aiAccepted: accepted,
        aiBackpressure: 15 - accepted,
        responseBytes: bytes,
        recovered,
        elapsedMs: Math.round(performance.now() - t0),
        cpuMs: Math.round((used.system + used.user) / 1000),
        maxRSSKiB: process.resourceUsage().maxRSS,
      },
      null,
      2,
    ),
  )
} finally {
  await app.close()
  await db.close()
  await rm(path, { recursive: true, force: true })
}
