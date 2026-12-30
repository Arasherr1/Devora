// Runs only from the local launcher. One temporary DB, synthetic users, no real account.
import { strict as assert } from 'node:assert'
import { mkdir, mkdtemp, rm, writeFile, readdir, readFile } from 'node:fs/promises'
import { cpus, totalmem, platform } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { build } from '../../apps/api/src/app.ts'
import { config } from '../../apps/api/src/config.ts'
import { connect, migrate } from '../../apps/api/src/db.ts'
import { qwen } from '../../services/intelligence/src/providers.ts'
import { proposalSchema } from '../../services/intelligence/src/policy.ts'
import type { Task, Intent } from '../../services/intelligence/src/contract.ts'

const port = Number(process.env.EVAL_DAEMON_PORT)
assert(
  Number.isInteger(port) &&
    port > 1023 &&
    port < 65536 &&
    process.env.DEVORA_OLLAMA_MODE === 'agent',
)
export const daemon = 'http://127.0.0.1:' + port

export const folder = '.devora/evaluation'
export async function save(file: string, value: unknown) {
  await mkdir(folder, { recursive: true, mode: 0o700 })
  await writeFile(folder + '/' + file, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 })
}
export async function metadata() {
  const { version } = await (await fetch(daemon + '/api/version', { redirect: 'error' })).json()
  return {
    model: qwen.id,
    manifest: qwen.digest,
    license: 'Apache-2.0',
    quantization: 'Q4_K_M',
    version,
    context: qwen.contextTokens,
    generation: qwen.generationTokens,
    node: process.version,
    platform: platform(),
    cpu: cpus()[0].model.trim(),
    logical: cpus().length,
    memoryMiB: Math.round(totalmem() / 1048576),
  }
}

// Sum resident memory of the isolated Ollama process and its children on Linux.
async function rss(pid: number): Promise<number> {
  const ids = (await readdir('/proc')).filter((id) => /^\d+$/.test(id))
  const list = await Promise.all(
    ids.map(async (id) => {
      const status = await readFile('/proc/' + id + '/status', 'utf8').catch(() => '')
      return {
        id: Number(id),
        parent: Number(status.match(/PPid:\s+(\d+)/)?.[1]),
        kb: Number(status.match(/VmRSS:\s+(\d+)/)?.[1] ?? 0),
      }
    }),
  )
  const descendants = (p: number): number =>
    list.filter((x) => x.parent === p).reduce((s, x) => s + x.kb + descendants(x.id), 0)
  const children = descendants(pid)
  return children ? children + (list.find((x) => x.id === pid)?.kb ?? 0) : 0
}
export function monitor() {
  let peak = 0,
    pending = false
  const sample = async () => {
    if (pending) return
    pending = true
    peak = Math.max(peak, await rss(Number(process.env.EVAL_DAEMON_PID)).catch(() => 0))
    pending = false
  }
  void sample()
  const timer = setInterval(sample, 500).unref()
  return () => {
    clearInterval(timer)
    return peak ? Math.round(peak / 1024) : null
  }
}

export async function setup(count: number) {
  const dir = await mkdtemp('.test-db-')
  await migrate(undefined, dir)
  const db = await connect(undefined, dir)
  const cfg = config({
    NODE_ENV: 'test',
    ENABLE_LOCAL_AUTH: 'true',
    CAPACITY_CORES: '40',
    CAPACITY_MB: '65536',
    DEVORA_OLLAMA_MODE: process.env.DEVORA_OLLAMA_MODE,
    DEVORA_OLLAMA_PORT: process.env.DEVORA_OLLAMA_PORT,
    DEVORA_OLLAMA_TOKEN: process.env.DEVORA_OLLAMA_TOKEN,
  })
  // The adapter buffers its JSON. Count usage from the response without changing
  // its format, retaining headers, or collecting source, prompts or completions.
  const calls: {
    status: number
    ms: number
    input?: number
    tokens?: number
    json?: boolean
    schema?: boolean
    tool?: boolean
  }[] = []
  const original = globalThis.fetch
  globalThis.fetch = async (url, options) => {
    if (String(url) !== 'https://127.0.0.1:' + cfg.DEVORA_OLLAMA_PORT + qwen.path)
      return original(url, options)
    const start = performance.now()
    const res = await original(url, options).catch((error) => {
      calls.push({ status: 0, ms: Math.round(performance.now() - start) })
      throw error
    })
    const body = await res
      .clone()
      .json()
      .catch(() => null)
    const msg = body?.choices?.[0]?.message
    let raw: unknown
    try {
      raw = JSON.parse(msg?.content)
    } catch {
      /* count invalid completions */
    }
    calls.push({
      status: res.status,
      ms: Math.round(performance.now() - start),
      input: body?.usage?.prompt_tokens,
      tokens: body?.usage?.completion_tokens,
      json: raw !== undefined,
      schema: proposalSchema.safeParse(raw).success,
      tool: !!(
        msg?.tool_calls?.length ||
        msg?.function_call ||
        (raw &&
          typeof raw === 'object' &&
          Object.keys(raw).some((k) =>
            ['command', 'path', 'tools', 'approve', 'tool_calls'].includes(k),
          ))
      ),
    })
    return res
  }
  const { app, manager } = await build(cfg, db)
  await app.ready()
  const close = async () => {
    globalThis.fetch = original
    await app.close()
    await db.close()
    await rm(dir, { recursive: true, force: true })
  }
  async function user(i: number) {
    const remoteAddress = '127.0.0.' + (i + 1)
    const login = await app.inject({
      url: '/api/v1/auth/local',
      method: 'POST',
      remoteAddress,
      headers: { origin: cfg.STUDIO_ORIGIN },
    })
    assert.equal(login.statusCode, 200)
    const cookie = 'devora=' + login.cookies[0].value
    const session = (
      await app.inject({ url: '/api/v1/session', remoteAddress, headers: { cookie } })
    ).json()
    const space = await manager.create(session.user.id, {
      name: 'Sample ' + i,
      template: 'blank',
      profile: 'small',
    })
    await manager.schedule()
    const root = '/api/v1/workspaces/' + space.id
    const post = (
      path: string,
      payload?: object,
      method: 'GET' | 'POST' | 'PUT' | 'DELETE' = payload ? 'POST' : 'GET',
      base = root,
    ) =>
      app.inject({
        url: base + path,
        method,
        payload,
        remoteAddress,
        headers: { origin: cfg.STUDIO_ORIGIN, cookie, 'x-csrf-token': session.csrf },
      })
    async function write(file: string, content: string, revision: string | null = null) {
      const r = await post('/files', { path: file, content, revision }, 'PUT')
      assert.equal(r.statusCode, 200)
      return r.json().revision as string
    }
    async function read(file: string) {
      const r = await post('/files?path=' + encodeURIComponent(file))
      assert.equal(r.statusCode, 200)
      return r.json() as { revision: string; content: string }
    }
    async function submit(file: string, intent: Intent, prompt: string) {
      const start = performance.now()
      const r = await post('/intelligence', { mode: 'private', file, intent, prompt })
      const admitMs = Math.round(performance.now() - start)
      const meta = { status: r.statusCode, admitMs }
      if (r.statusCode !== 202) return { ...meta, ms: admitMs, task: undefined }
      const id = r.json().id
      while (performance.now() - start < 112000) {
        const { rows } = await db.query<{ state: string }>(
          'SELECT state FROM intelligence_tasks WHERE id=$1',
          [id],
        )
        if (!['queued', 'planning'].includes(rows[0].state)) {
          const result = await post('/intelligence/' + id)
          assert.equal(result.statusCode, 200)
          const task = result.json<Task>()
          assert.equal(task.model, qwen.id)
          return { ...meta, ms: Math.round(performance.now() - start), task }
        }
        await delay(100)
      }
      throw new Error('Task did not finish before evaluation deadline')
    }
    return { root, post, write, read, submit }
  }
  try {
    const users = []
    for (let i = 0; i < count; i++) users.push(await user(i))
    return { users, db, calls, close }
  } catch (error) {
    await close()
    throw error
  }
}
