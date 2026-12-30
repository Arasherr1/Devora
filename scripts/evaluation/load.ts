import { strict as assert } from 'node:assert'
import { setTimeout as delay } from 'node:timers/promises'
import { summarize } from './metrics.ts'
import { daemon, metadata, monitor, save, setup } from './core.ts'
import { ollama, qwen } from '../../services/intelligence/src/providers.ts'
import { limits } from '../../services/intelligence/src/policy.ts'

const file = 'value.ts'
const prompt = 'What number does value() return? Answer with digits only.'
function source(i: number) {
  return 'export function value(){ return ' + (i + 10) + ' + 2 }\n'
}
async function local(path: string, body?: unknown) {
  const r = await fetch(daemon + '/api/' + path, {
    method: body ? 'POST' : 'GET',
    redirect: 'error',
    headers: { 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(limits.inferenceTimeout),
  })
  assert.equal(r.status, 200)
  return r
}
async function resident() {
  const status = await (await local('ps')).json()
  return status.models.some((m: { digest: string }) => m.digest === qwen.digest)
}
async function unload() {
  if (await resident()) await local('generate', { model: qwen.id, keep_alive: 0, stream: false })
  for (let i = 0; i < 100 && (await resident()); i++) await delay(200)
  assert.equal(await resident(), false)
}
// Core receives complete JSON. Time first content separately on the dedicated
// daemon with the adapter's template, schema and token budget, never customer data.
async function probe() {
  let body
  const adapter = ollama('chat', 1443, 'fixture', async (_url, init) => {
    body = JSON.parse(String(init?.body))
    return Response.json({
      model: qwen.id,
      choices: [{ finish_reason: 'stop', message: { content: '{"response":"12"}' } }],
    })
  })
  await adapter.complete(
    { mode: 'private', intent: 'chat', file, source: source(0), prompt },
    new AbortController().signal,
  )
  const request = body as unknown as {
    messages: unknown
    response_format: { json_schema: { schema: unknown } }
  }
  const start = performance.now()
  const response = await local('chat', {
    model: qwen.id,
    messages: request.messages,
    stream: true,
    format: request.response_format.json_schema.schema,
    options: { temperature: 0, num_predict: qwen.generationTokens },
  })
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = '',
    first = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += value
      const lines = buffer.split('\n')
      buffer = lines.pop()!
      for (const line of lines) {
        if (!line.trim()) continue
        const event = JSON.parse(line)
        if (!first && event.message?.content) first = performance.now() - start
        if (event.done) {
          assert(first > 0 && event.eval_duration > 0 && event.eval_count > 0)
          return {
            firstContentMs: Math.round(first),
            totalMs: Math.round(performance.now() - start),
            loadMs: Math.round(event.load_duration / 1e6),
            outputTokens: event.eval_count,
            inputTokens: event.prompt_eval_count,
            decodePerSecond: +((event.eval_count * 1e9) / event.eval_duration).toFixed(2),
          }
        }
      }
    }
    throw Error('Incomplete stream')
  } finally {
    await reader.cancel()
  }
}

const meta = await metadata()
const { users, db, calls, close } = await setup(15)
const waves: unknown[] = []
const probes: unknown[] = []
async function exercise(size: number, intent: 'chat' | 'agent') {
  const clients = users.slice(0, size)
  const before = await Promise.all(clients.map((u) => u.read(file)))
  const question =
    intent === 'chat'
      ? prompt
      : 'Replace "+ 2" with "+ 3" in the return expression. Change nothing else.'
  await unload()
  for (const warm of [false, true]) {
    assert.equal(await resident(), warm)
    const end = monitor()
    const start = performance.now()
    const replies = await Promise.all(clients.map((u) => u.submit(file, intent, question)))
    const wallMs = Math.round(performance.now() - start)
    const peakMiB = end()
    const results = []
    for (const [i, { task, ...metrics }] of replies.entries()) {
      const u = clients[i]
      assert.deepEqual(await u.read(file), before[i])
      if (task) assert.equal(task.intent, intent)
      let correct = false
      if (intent === 'chat') {
        assert(!task?.diff)
        correct = task?.output.trim() === String(i + 12)
      } else if (task?.state === 'awaiting_approval') {
        assert(task.diff)
        const { rows } = await db.query<{ after_content: string }>(
          'SELECT after_content FROM intelligence_tasks WHERE id=$1',
          [task.id],
        )
        correct = rows[0].after_content === source(i).replace('+ 2', '+ 3')
        const cancelled = await u.post('/intelligence/' + task.id + '/cancel', undefined, 'POST')
        assert.equal(cancelled.json().state, 'cancelled')
        assert.deepEqual(await u.read(file), before[i])
      } else assert(!task?.diff)
      results.push({ ...metrics, state: task?.state ?? 'rejected', correct })
    }
    const summary = summarize(results)
    const row = { size, intent, warm, wallMs, peakMiB, summary, results, calls: calls.splice(0) }
    waves.push(row)
    console.log(JSON.stringify({ size, intent, warm, wallMs, peakMiB, ...summary }))
    await save('load.json', { meta, waves, probes })
  }
}
try {
  for (const [i, u] of users.entries()) await u.write(file, source(i))
  for (const size of [1, 5, 10, 15]) await exercise(size, 'chat')
  await exercise(15, 'agent')
  await unload()
  for (const warm of [false, true]) {
    assert.equal(await resident(), warm)
    const row = { warm, ...(await probe()) }
    probes.push(row)
    console.log(JSON.stringify(row))
    await save('load.json', { meta, waves, probes })
  }
} finally {
  await close()
}
