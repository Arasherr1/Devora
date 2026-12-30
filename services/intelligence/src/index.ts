import { Readable } from 'node:stream'
import { setTimeout as sleep } from 'node:timers/promises'
import type { FastifyRequest, FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { NewTask, Overview, State } from './contract.ts'
import { details, store, sweep, type Database, type Store } from './store.ts'
import { browseContext, checkSource, type ContextReader } from './context.ts'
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
export { selfHosted, ollama, type Provider } from './providers.ts'

interface Dependencies extends ContextReader {
  db: Database
  authorize(req: FastifyRequest, workspaceId: string): Promise<string>
  write(
    workspaceId: string,
    path: string,
    content: string,
    revision: string | null,
  ): Promise<{ path: string; revision: string }>
  enableMock?: boolean
  providers?: Provider[]
}

// Recheck the live session, workspace status and actor at each tool boundary.
function scoped(deps: Dependencies, req: FastifyRequest, workspace: string, user: string) {
  async function check() {
    if ((await deps.authorize(req, workspace)) !== user) throw new Error('Access changed')
  }
  return {
    check,
    async read(_id: string, path: string) {
      await check()
      return deps.read(workspace, path)
    },
    async list(_id: string, path: string, offset = 0) {
      await check()
      return deps.list(workspace, path, offset)
    },
    async write(path: string, content: string, expected: string, signal: AbortSignal) {
      await check()
      signal.throwIfAborted()
      return deps.write(workspace, path, content, expected)
    },
  }
}
type Tools = ReturnType<typeof scoped>

const taskRoute = z.object({ id: z.uuid(), task: z.uuid() })
const workspaceRoute = taskRoute.omit({ task: true })
const busy: State[] = ['queued', 'planning', 'executing', 'verifying']

async function plan(
  tools: Tools,
  store: Store,
  workspace: string,
  id: string,
  request: NewTask,
  provider: Provider,
  signal: AbortSignal,
) {
  if (!(await store.plan(id))) return
  if (request.file) await checkSource(tools, workspace, request.file, signal)
  signal.throwIfAborted()
  const file = request.file ? await tools.read(workspace, request.file) : undefined
  if (file && (!permitted(file.content, limits.input) || file.path !== request.file))
    throw new PolicyError('This file is sensitive, too large or unavailable for analysis.')
  const entries = file
    ? undefined
    : (await browseContext(tools, workspace, '', 0, signal)).entries
        .map((e) => e.name)
        .filter((name) => safePath(name) && permitted(name, 100))
        .slice(0, 25)
  signal.throwIfAborted()
  await tools.check()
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
  await tools.check()
  signal.throwIfAborted()
  await store.finish(id, response, units, checkpoint)
}

async function apply(tools: Tools, store: Store, workspace: string, id: string, restore: boolean) {
  const row = await store.claim(id, restore)
  if (!row) return false
  const expected = restore ? row.revision_after : row.revision_before
  const content = restore ? row.before_content : row.after_content
  const path = row.file_path
  try {
    if (content === null || !path || !expected || !safePath(path))
      throw new Error('Checkpoint unavailable')
    const deadline = AbortSignal.timeout(limits.timeout)
    await checkSource(tools, workspace, path, deadline)
    deadline.throwIfAborted()
    const saved = await tools.write(path, content, expected, deadline)
    if (saved.path !== path || !saved.revision) throw new Error('Mismatched save result')
    if (!(await store.verify(id))) throw new Error('Claim lost')
    const verify = await tools.read(workspace, path)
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
      model: providers.length === 1 ? providers[0].model.id : undefined,
      provider: providers[0]?.model.location ?? 'unavailable',
      modes: (['auto', 'fast', 'pro', 'private', 'byok'] as const).map((mode) => ({
        mode,
        available: !!select(providers, mode, 'chat', ''),
        agent: !!select(providers, mode, 'agent', ''),
      })),
    }
    return reply.header('cache-control', 'no-store').send(response)
  })

  app.get(
    base + '/context',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const params = workspaceRoute.safeParse(req.params)
      const query = z
        .object({
          path: z
            .string()
            .max(384)
            .refine((path) => !path || safePath(path))
            .default(''),
          offset: z.coerce.number().int().min(0).max(100000).default(0),
        })
        .strict()
        .safeParse(req.query)
      if (!params.success || !query.success)
        return reply.code(400).send({ error: 'Invalid context path' })
      const { id } = params.data
      const user = await deps.authorize(req, id)
      try {
        const page = await browseContext(
          scoped(deps, req, id, user),
          id,
          query.data.path,
          query.data.offset,
          AbortSignal.timeout(limits.timeout),
        )
        return reply.header('cache-control', 'no-store').send(page)
      } catch (error) {
        if (error instanceof PolicyError) return reply.code(422).send({ error: error.message })
        throw error
      }
    },
  )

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
    const { offlineOnly, ...request } = payload.data
    const provider = select(providers, request.mode, request.intent, request.prompt)
    if (!provider || (offlineOnly && provider.model.location !== 'mock'))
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
    // Keep the planning deadline below the two-minute abandoned worker sweep.
    const deadline =
      provider.model.location === 'self-hosted' ? limits.inferenceTimeout : limits.timeout
    const timeout = setTimeout(() => controller.abort(), deadline).unref()
    controller.signal.addEventListener(
      'abort',
      () => {
        void tasks
          .fail(taskId, 'Planning timed out or worker stopped.')
          .catch(() => app.log.warn('Task timeout cleanup failed'))
      },
      { once: true },
    )
    void plan(scoped(deps, req, id, user), tasks, id, taskId, request, provider, controller.signal)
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
    return reply.header('cache-control', 'no-store').code(202).send(details(task))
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

  app.delete(base + '/:task', { bodyLimit: 256 }, async (req, reply) => {
    const params = taskRoute.safeParse(req.params)
    const body = z.object({ confirm: z.uuid() }).strict().safeParse(req.body)
    if (!params.success || !body.success || params.data.task !== body.data.confirm)
      return reply.code(400).send({ error: 'Confirm the selected task.' })
    const { id, task } = params.data
    const user = await deps.authorize(req, id)
    const tasks = store(deps.db, user, id)
    if (!(await tasks.get(task))) return reply.code(404).send({ error: 'Task unavailable' })
    if (!(await tasks.forget(task)))
      return reply.code(409).send({ error: 'Finish or cancel this task before deleting it.' })
    return reply.code(204).send()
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
    const existing = await tasks.get(task)
    if (!existing) return reply.code(404).send({ error: 'Task unavailable' })
    if (
      action !== 'cancel' &&
      !providers.some(
        ({ model }) =>
          model.available && model.id === existing.model && model.capabilities.includes('agent'),
      )
    )
      return reply.code(409).send({ error: 'This model is no longer enabled for edits.' })
    try {
      if (action === 'cancel') {
        if (!(await tasks.cancel(task)))
          return reply.code(409).send({ error: 'This operation can no longer be stopped.' })
        controllers.get(task)?.abort()
      } else if (
        !(await apply(scoped(deps, req, id, user), tasks, id, task, action === 'restore'))
      ) {
        return reply.code(409).send({ error: 'This task cannot perform that action.' })
      }
    } catch (error) {
      if (uniqueViolation(error)) return reply.code(429).send({ error: 'Worker busy. Try again.' })
      throw error
    }
    const row = await tasks.get(task)
    if (!row) return reply.code(404).send({ error: 'Task unavailable' })
    return reply.header('cache-control', 'no-store').send(details(row))
  })
}
