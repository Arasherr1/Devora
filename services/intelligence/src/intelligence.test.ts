import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import Fastify, { type FastifyInstance } from 'fastify'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { registerIntelligence, selfHosted, type Provider } from './index.ts'
import type { Task } from './contract.ts'
import { limits, checkProposal } from './policy.ts'
import { sweep } from './store.ts'

const workspace = randomUUID(),
  owner = randomUUID(),
  other = randomUUID(),
  foreign = randomUUID()
const base = '/api/v1/workspaces/' + workspace + '/intelligence'
const file = 'src/greeting.ts'
const original = 'export function hello(){return "Hello"}\n// TODO: improve greeting\n'
const edit = { intent: 'agent', mode: 'auto', prompt: 'Replace "Hello" with "Greetings"', file }
const chat = { intent: 'chat', mode: 'fast', prompt: 'Summarize', file } as const
const model: Provider['model'] = {
  id: 'test-only',
  context: 65536,
  output: 4096,
  tier: 'pro',
  available: true,
  latencyMs: 100,
  capabilities: ['agent', 'chat'],
  location: 'self-hosted',
  license: 'test fixture',
}
const db = new PGlite()
let app: FastifyInstance
let snapshot = { path: file, content: original, revision: 'rev-1' }
const read = vi.fn(async () => snapshot)
const rules = new Map<string, string>()
let access = true
const readWorkspace = async (_workspace: string, path: string) => {
  if (path.endsWith('ignore')) {
    if (!rules.has(path)) throw Object.assign(new Error('Missing'), { statusCode: 404 })
    return { path, content: rules.get(path)!, revision: 'ignore-test' }
  }
  return read()
}
const write = vi.fn(async (_id: string, path: string, content: string, revision: string | null) => {
  if (snapshot.revision !== revision) throw new Error('Conflict')
  snapshot = { path, content, revision: randomUUID() }
  return snapshot
})

function setup(provider?: Provider) {
  const server = Fastify()
  registerIntelligence(server, {
    db,
    read: readWorkspace,
    write,
    authorize: async (req, w) => {
      if (!access || w !== workspace)
        throw Object.assign(new Error('Forbidden'), { statusCode: 403 })
      return req.headers['x-test-user'] === other ? other : owner
    },
    list: async (_workspace, folder, offset) => ({
      entries: (folder
        ? ['greeting.ts', 'local.json', 'tokens.txt', 'dist', '../wrong.ts']
        : ['src', '.env', 'credentials.txt', 'app.js', 'logo.png']
      ).map((name) => ({
        name,
        path: (folder ? folder + '/' : '') + name,
        kind: name === 'src' || name === 'dist' ? 'directory' : 'file',
      })),
      nextOffset: offset ? 0 : 100,
    }),
    ...(provider ? { providers: [provider] } : { enableMock: true }),
  })
  return server
}

beforeAll(async () => {
  await db.exec(`CREATE TABLE users(id uuid primary key);CREATE TABLE workspaces(id uuid primary key);
    CREATE TABLE audit(actor uuid,action text,target uuid);
    INSERT INTO users VALUES ('${owner}'),('${other}'); INSERT INTO workspaces VALUES ('${workspace}');`)
  const schema = await readFile(new URL('../schema.sql', import.meta.url), 'utf8')
  await db.exec(schema)
  await db.exec(schema)
  app = setup()
})
beforeEach(async () => {
  await db.exec('TRUNCATE intelligence_tasks,intelligence_usage,audit')
  snapshot = { path: file, content: original, revision: 'rev-1' }
  rules.clear()
  access = true
  read.mockClear()
  write.mockClear()
})
afterAll(async () => {
  await app.close()
  await db.close()
})

async function submit(payload: object, server = app) {
  const result = await server.inject({ method: 'POST', url: base, payload })
  expect(result.statusCode, result.body).toBe(202)
  return result.json<Task>()
}
async function waitForTask(id: string, server = app) {
  const stream = await server.inject({ url: base + '/' + id + '/events' })
  expect(stream.statusCode, stream.body).toBe(200)
  return JSON.parse(stream.body.trim().split('\n').at(-1)!) as Task
}
async function action(id: string, command: string, user = owner) {
  return app.inject({
    method: 'POST',
    url: base + '/' + id + '/' + command,
    headers: { 'x-test-user': user },
  })
}

describe('persisted intelligence HTTP workflows', () => {
  it('scopes each task to a workspace and user and never writes without explicit approval', async () => {
    const pending = await submit(edit)
    const proposal = await waitForTask(pending.id)
    expect(proposal.state).toBe('awaiting_approval')
    expect(proposal.diff).toContain('Greetings')
    expect(write).not.toHaveBeenCalled()
    expect((await action(pending.id, 'approve', other)).statusCode).toBe(404)
    expect(
      (await app.inject({ url: base + '/' + pending.id, headers: { 'x-test-user': other } }))
        .statusCode,
    ).toBe(404)
    expect((await app.inject({ url: base.replace(workspace, foreign) })).statusCode).toBe(403)
    const approvals = await Promise.all([
      action(pending.id, 'approve'),
      action(pending.id, 'approve'),
    ])
    expect(approvals.map((r) => r.statusCode).sort()).toEqual([200, 409])
    expect(write).toHaveBeenCalledTimes(1)
    expect(snapshot.content).toContain('Greetings')
    const done = await waitForTask(pending.id)
    expect(done.activity.map((a) => a.state)).toEqual([
      'queued',
      'planning',
      'awaiting_approval',
      'executing',
      'verifying',
      'completed',
    ])
    expect(done.canRestore).toBe(true)
    expect((await action(done.id, 'restore')).json<Task>().state).toBe('restored')
    expect(snapshot.content).toBe(original)
    expect((await action(done.id, 'restore')).statusCode).toBe(409)
  })

  it('cancels pending review and denies stale writes and stale undo', async () => {
    const cancelled = await waitForTask((await submit(edit)).id)
    expect((await action(cancelled.id, 'cancel')).json<Task>().state).toBe('cancelled')
    expect((await action(cancelled.id, 'approve')).statusCode).toBe(409)
    const stale = await waitForTask((await submit(edit)).id)
    snapshot.revision = 'rev-2'
    expect((await action(stale.id, 'approve')).json<Task>().state).toBe('failed')
    const next = await waitForTask((await submit(edit)).id)
    expect((await action(next.id, 'approve')).json<Task>().state).toBe('completed')
    snapshot = { ...snapshot, content: 'concurrent', revision: 'rev-4' }
    expect((await action(next.id, 'restore')).json<Task>().state).toBe('failed')
    expect(snapshot.content).toBe('concurrent')
  })

  it('enforces nested ignore files before browsing, reading, and approving a saved patch', async () => {
    rules.set('.gitignore', '*.js\nsrc/local.json')
    rules.set('src/.devoraignore', '!local.json')
    const root = (await app.inject({ url: base + '/context' })).json()
    expect(root.entries.map((v: { name: string }) => v.name)).toEqual(['src'])
    expect(root.nextOffset).toBe(100)
    const children = (await app.inject({ url: base + '/context?path=src&offset=100' })).json()
    expect(children.entries.map((v: { path: string }) => v.path)).toEqual([file])
    expect(children.nextOffset).toBeNull()
    expect((await app.inject({ url: base + '/context?path=../src' })).statusCode).toBe(400)
    expect(
      (await app.inject({ url: base.replace(workspace, foreign) + '/context' })).statusCode,
    ).toBe(403)
    expect(read).not.toHaveBeenCalled()
    const pending = await waitForTask((await submit(edit)).id)
    expect(pending.state).toBe('awaiting_approval')
    rules.set('src/.devoraignore', 'greeting.ts')
    expect((await action(pending.id, 'approve')).json<Task>().state).toBe('failed')
    expect(write).not.toHaveBeenCalled()
    read.mockClear()
    expect((await waitForTask((await submit(chat)).id)).state).toBe('failed')
    rules.set('.gitignore', 'src/')
    expect((await app.inject({ url: base + '/context?path=src' })).statusCode).toBe(422)
    rules.set('.gitignore', 'x'.repeat(33000))
    expect((await app.inject({ url: base + '/context' })).statusCode).toBe(422)
    expect(read).not.toHaveBeenCalled()
  })

  it('pins offline requests and rechecks access after reading the selected file', async () => {
    const provider: Provider = { model, complete: vi.fn(async () => ({ response: 'Fixture' })) }
    const server = setup(provider)
    try {
      expect(
        (
          await server.inject({
            method: 'POST',
            url: base,
            payload: { ...chat, offlineOnly: true },
          })
        ).statusCode,
      ).toBe(503)
      expect(read).not.toHaveBeenCalled()
      read.mockImplementationOnce(async () => {
        access = false
        return snapshot
      })
      const task = await submit(chat, server)
      await vi.waitFor(async () => {
        const { rows } = await db.query('SELECT state FROM intelligence_tasks WHERE id=$1', [
          task.id,
        ])
        expect(rows[0]).toEqual({ state: 'failed' })
      })
      expect(provider.complete).not.toHaveBeenCalled()
      expect(write).not.toHaveBeenCalled()
    } finally {
      access = true
      await server.close()
    }
  })

  it('deletes a confirmed inactive task and its checkpoint without resetting usage or writing', async () => {
    const pending = await waitForTask((await submit(edit)).id)
    const forget = (user = owner, confirm = pending.id) =>
      app.inject({
        method: 'DELETE',
        url: base + '/' + pending.id,
        headers: { 'x-test-user': user },
        payload: { confirm },
      })
    expect((await forget()).statusCode).toBe(409)
    expect((await action(pending.id, 'approve')).json<Task>().canRestore).toBe(true)
    expect((await forget(other)).statusCode).toBe(404)
    expect((await forget(owner, randomUUID())).statusCode).toBe(400)
    expect((await forget()).statusCode).toBe(204)
    expect((await forget()).statusCode).toBe(404)
    const overview = (await app.inject({ url: base })).json()
    expect(overview.tasks).toEqual([])
    expect(overview.budget.used).toBe(pending.units)
    expect(write).toHaveBeenCalledTimes(1)
    expect((await action(pending.id, 'restore')).statusCode).toBe(404)
    expect(
      (
        await db.query('SELECT action FROM audit WHERE actor=$1 AND target=$2 ORDER BY action', [
          owner,
          pending.id,
        ])
      ).rows,
    ).toEqual([
      { action: 'intelligence.edit.approved' },
      { action: 'intelligence.edit.verified' },
      { action: 'intelligence.task.deleted' },
    ])
  })

  it('detects read-back mismatch before claiming completion', async () => {
    const pending = await waitForTask((await submit(edit)).id)
    read.mockResolvedValueOnce(snapshot)
    expect((await action(pending.id, 'approve')).json<Task>().state).toBe('failed')
  })

  it('filters sensitive paths, oversized files and unavailable modes before model use', async () => {
    for (const path of [
      '../test.ts',
      '.env',
      'id_rsa.txt',
      'secrets.json',
      'lib/credentials.ts',
      'src/a\0.ts',
    ]) {
      expect(
        (await app.inject({ method: 'POST', url: base, payload: { ...chat, file: path } }))
          .statusCode,
      ).toBe(400)
    }
    for (const mode of ['private', 'byok', 'pro']) {
      expect(
        (await app.inject({ method: 'POST', url: base, payload: { ...chat, mode } })).statusCode,
      ).toBe(503)
    }
    expect(read).not.toHaveBeenCalled()
    snapshot.content = 'x'.repeat(limits.input + 1)
    expect((await waitForTask((await submit(chat)).id)).state).toBe('failed')
    snapshot.content = 'password = "test-example-only"'
    expect((await waitForTask((await submit(chat)).id)).state).toBe('failed')
  })

  it('summarizes context, counts usage and purges expired tasks', async () => {
    const task = await waitForTask((await submit(chat)).id)
    expect(task.output).toContain('hello')
    expect(task.output).toContain('FIXME lines: 2')
    const overview = (await app.inject({ url: base })).json()
    expect(overview.budget.used).toBe(task.units)
    expect(overview.tasks).toHaveLength(1)
    const root = await waitForTask((await submit({ ...chat, file: undefined })).id)
    expect(root.output).toContain('src')
    expect(root.output).not.toMatch(/env|credentials/)
    await db.exec(`UPDATE intelligence_tasks SET created_at=now()-interval '2 days',updated_at=now()-interval '2 days';
    UPDATE intelligence_usage SET requests=${limits.requests}`)
    await sweep(db)
    expect((await app.inject({ url: base })).json().tasks).toEqual([])
    expect((await app.inject({ method: 'POST', url: base, payload: chat })).statusCode).toBe(429)
  })

  it('prevents duplicate active work, cancels inference and rejects an injected chat edit', async () => {
    let release!: (v: unknown) => void
    const blocked = new Promise((resolve) => {
      release = resolve
    })
    const provider: Provider = { model, complete: vi.fn(async () => blocked) }
    const server = setup(provider)
    try {
      const active = await submit(chat, server)
      await vi.waitFor(() => expect(provider.complete).toHaveBeenCalled())
      expect((await server.inject({ method: 'POST', url: base, payload: chat })).statusCode).toBe(
        429,
      )
      const stopped = await server.inject({
        method: 'POST',
        url: base + '/' + active.id + '/cancel',
      })
      expect(stopped.json<Task>().state).toBe('cancelled')
      release({ response: 'Attempt', replace: { from: 'hello', to: 'ignored' } })
      expect((await waitForTask(active.id, server)).state).toBe('cancelled')
      expect((await waitForTask((await submit(chat, server)).id, server)).state).toBe('failed')
      expect(write).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })
})

describe('model boundaries', () => {
  it('accepts one exact literal replacement only and denies additional tool fields', () => {
    expect(checkProposal({ response: 'Ready', replace: { from: 'x', to: '$&' } }, 'x').next).toBe(
      '$&',
    )
    expect(() =>
      checkProposal({ response: 'Ready', replace: { from: 'x', to: 'y' } }, 'xx'),
    ).toThrow()
    expect(() => checkProposal({ response: 'Ready', command: 'unsupported' })).toThrow()
  })
  it('uses operator-supplied HTTPS inference only, disallows redirects and validates envelope', async () => {
    const transport = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ choices: [{ message: { content: '{"response":"Hello"}' } }] }),
        ),
    )
    const client = selfHosted(
      model,
      'https://inference.invalid/v1/chat/completions',
      'test-only',
      transport,
    )
    expect(
      await client.complete({ ...chat, mode: 'private' }, new AbortController().signal),
    ).toEqual({ response: 'Hello' })
    expect(transport).toHaveBeenCalledWith(
      expect.any(URL),
      expect.objectContaining({ redirect: 'error' }),
    )
    expect(() => selfHosted(model, 'http://inference.invalid', 'test-only', transport)).toThrow()
  })
})
