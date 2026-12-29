import { Readable } from 'node:stream'
import { setTimeout as sleep } from 'node:timers/promises'
import type { FastifyRequest, FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { NewTask, Overview, State } from './contract.ts'
import { details, store, sweep, type Database, type Store } from './store.ts'
import { mock, select, type Provider } from './providers.ts'
import {
  checkProposal,
  limits,
  permitted,
  PolicyError,
  requestSchema,
  reserve,
  safePath,
} from './policy.ts'
export { selfHosted, type Provider } from './providers.ts'

interface Dependencies {
  db: Database
  authorize(req: FastifyRequest, workspaceId: string): Promise<string>
  read(
    workspaceId: string,
    path: string,
  ): Promise<{ path: string; content: string; revision: string }>
  write(
    workspaceId: string,
    path: string,
    content: string,
    revision: string | null,
  ): Promise<{ path: string; revision: string }>
  list(
    workspaceId: string,
    path: string,
  ): Promise<{ entries: { path: string; name: string; kind: 'file' | 'directory' }[] }>
  enableMock?: boolean
  providers?: Provider[]
}

const taskRoute = z.object({ id: z.uuid(), task: z.uuid() })
const workspaceRoute = taskRoute.omit({ task: true })
const busy: State[] = ['queued', 'planning', 'executing', 'verifying']

async function plan(
  deps: Dependencies,
  store: Store,
  workspace: string,
  id: string,
  request: NewTask,
  provider: Provider,
  signal: AbortSignal,
) {
  if (!(await store.plan(id))) return
  const file = request.file ? await deps.read(workspace, request.file) : undefined
  if (file && (!permitted(file.content, limits.input) || file.path !== request.file))
    throw new PolicyError('This file is sensitive, too large or unavailable for analysis.')
  const entries = file
    ? undefined
    : (await deps.list(workspace, '')).entries
        .map((e) => e.name)
        .filter((name) => safePath(name) && permitted(name, 100))
        .slice(0, 25)
  signal.throwIfAborted()
  const generated = await provider.complete({ ...request, source: file?.content, entries }, signal)
  signal.throwIfAborted()
  // Never infer file names, target revisions, approval, or tool permissions from model output.
  const { response, next } = checkProposal(
    generated,
    request.intent === 'agent' ? file?.content : undefined,
  )
  const checkpoint =
    file && next !== undefined
      ? { before: file.content, after: next, revision: file.revision }
      : undefined
  const units =
    Buffer.byteLength(request.prompt) +
    Buffer.byteLength(file?.content ?? entries?.join('\n') ?? '') +
    Buffer.byteLength(JSON.stringify(generated))
  if (units > reserve) throw new PolicyError('Usage limit reached.')
  await store.finish(id, response, units, checkpoint)
}

async function apply(
  deps: Dependencies,
  store: Store,
  workspace: string,
  id: string,
  restore: boolean,
) {
  const row = await store.claim(id, restore)
  if (!row) return false
  const expected = restore ? row.revision_after : row.revision_before
  const content = restore ? row.before_content : row.after_content
  const path = row.file_path
  try {
    if (content === null || !path || !expected || !safePath(path))
      throw new Error('Checkpoint unavailable')
    const saved = await deps.write(workspace, path, content, expected)
    if (!(await store.verify(id))) throw new Error('Claim lost')
    const verify = await deps.read(workspace, path)
    if (verify.revision !== saved.revision || verify.content !== content || verify.path !== path)
      throw new Error('Read-back mismatch')
    await store.complete(id, verify.revision, restore)
  } catch {
    await store.fail(
      id,
      'Write or verification failed. Check the saved file for concurrent changes before retrying.',
    )
  }
  return true
}

function uniqueViolation(error: unknown) {
  return !!error && typeof error === 'object' && 'code' in error && error.code === '23505'
}

export function registerIntelligence(app: FastifyInstance, deps: Dependencies) {
  const providers = deps.enableMock ? [mock] : (deps.providers ?? [])
  if (deps.enableMock && deps.providers?.length)
    throw new Error('Do not mix mock and private inference')
  const base = '/api/v1/workspaces/:id/intelligence'
  const controllers = new Map<string, AbortController>()
  const gc = () => sweep(deps.db).catch(() => app.log.warn('Intelligence cleanup failed'))
  const timer = setInterval(gc, 60000).unref()
  app.addHook('onReady', gc)
  app.addHook('onClose', async () => {
    clearInterval(timer)
    controllers.forEach((c) => c.abort())
  })

  app.get(base, async (req, reply) => {
    const params = workspaceRoute.safeParse(req.params)
    if (!params.success) return reply.code(400).send({ error: 'Invalid workspace' })
    const { id } = params.data
    const user = await deps.authorize(req, id)
    const response: Overview = {
      ...(await store(deps.db, user, id).list()),
      provider: providers[0]?.model.location ?? 'unavailable',
      modes: (['auto', 'fast', 'pro', 'private', 'byok'] as const).map((mode) => ({
        mode,
        available: !!select(providers, mode, 'chat', ''),
      })),
    }
    return reply.header('cache-control', 'no-store').send(response)
  })

  app.post(base, { bodyLimit: 8192 }, async (req, reply) => {
    const params = workspaceRoute.safeParse(req.params)
    const payload = requestSchema.safeParse(req.body)
    if (!params.success || !payload.success)
      return reply
        .code(400)
        .send({ error: 'Check the request and select an eligible source file. Avoid secrets.' })
    const { id } = params.data
    const user = await deps.authorize(req, id)
    const tasks = store(deps.db, user, id)
    const request = payload.data
    const provider = select(providers, request.mode, request.intent, request.prompt)
    if (!provider)
      return reply
        .code(503)
        .send({ error: 'This mode is unavailable. No fallback provider was used.' })
    let task
    try {
      task = await tasks.admit(request, provider.model.id)
    } catch (error) {
      if (!uniqueViolation(error)) throw error
    }
    if (!task) return reply.code(429).send({ error: 'Task capacity or daily usage limit reached.' })
    const taskId = task.id
    const controller = new AbortController()
    controllers.set(taskId, controller)
    const timeout = setTimeout(() => controller.abort(), limits.timeout).unref()
    controller.signal.addEventListener(
      'abort',
      () => {
        void tasks
          .fail(taskId, 'Planning timed out or worker stopped.')
          .catch(() => app.log.warn('Task timeout cleanup failed'))
      },
      { once: true },
    )
    void plan(deps, tasks, id, taskId, request, provider, controller.signal)
      .catch((error) =>
        tasks.fail(
          taskId,
          error instanceof PolicyError
            ? error.message
            : 'Could not read context or generate a valid response.',
        ),
      )
      .catch(() => app.log.warn('Task cleanup failed'))
      .finally(() => {
        clearTimeout(timeout)
        controllers.delete(taskId)
      })
    return reply.code(202).send(details(task))
  })

  app.get(base + '/:task', async (req, reply) => {
    const params = taskRoute.safeParse(req.params)
    if (!params.success) return reply.code(400).send({ error: 'Invalid task' })
    const { id, task } = params.data
    const user = await deps.authorize(req, id)
    const row = await store(deps.db, user, id).get(task)
    if (!row) return reply.code(404).send({ error: 'Task unavailable' })
    return reply.header('cache-control', 'no-store').send(details(row))
  })

  // NDJSON is resumable from the latest snapshot. Bound connection lifetime and emit only changes.
  app.get(base + '/:task/events', async (req, reply) => {
    const params = taskRoute.safeParse(req.params)
    if (!params.success) return reply.code(400).send({ error: 'Invalid task' })
    const { id, task } = params.data
    const user = await deps.authorize(req, id)
    const tasks = store(deps.db, user, id)
    const initial = await tasks.get(task)
    if (!initial) return reply.code(404).send({ error: 'Task unavailable' })
    async function* stream() {
      let last = 0
      for (let count = 0; count < 32 && !reply.raw.destroyed; count++) {
        if (count && (await deps.authorize(req, id)) !== user) return
        const row = count ? await tasks.get(task) : initial
        if (!row) return
        if (row.activity.length > last) {
          last = row.activity.length
          yield JSON.stringify(details(row)) + '\n'
        }
        if (!busy.includes(row.state)) return
        await sleep(500)
      }
    }
    return reply
      .type('application/x-ndjson')
      .header('cache-control', 'no-store')
      .send(Readable.from(stream()))
  })

  app.post(base + '/:task/:action', async (req, reply) => {
    const params = taskRoute
      .extend({ action: z.enum(['approve', 'cancel', 'restore']) })
      .safeParse(req.params)
    if (!params.success) return reply.code(400).send({ error: 'Invalid task action' })
    const { id, task, action } = params.data
    const user = await deps.authorize(req, id)
    const tasks = store(deps.db, user, id)
    if (!(await tasks.get(task))) return reply.code(404).send({ error: 'Task unavailable' })
    try {
      if (action === 'cancel') {
        if (!(await tasks.cancel(task)))
          return reply.code(409).send({ error: 'This operation can no longer be stopped.' })
        controllers.get(task)?.abort()
      } else if (!(await apply(deps, tasks, id, task, action === 'restore'))) {
        return reply.code(409).send({ error: 'This task cannot perform that action.' })
      }
    } catch (error) {
      if (uniqueViolation(error)) return reply.code(429).send({ error: 'Worker busy. Try again.' })
      throw error
    }
    const row = await tasks.get(task)
    if (!row) return reply.code(404).send({ error: 'Task unavailable' })
    return reply.send(details(row))
  })
}
