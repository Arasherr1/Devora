import { readFile } from 'node:fs/promises'
import { operations } from './admin.ts'
import Fastify, { type FastifyRequest } from 'fastify'
import cookie from '@fastify/cookie'
import limiter from '@fastify/rate-limit'
import ws from '@fastify/websocket'
import swagger from '@fastify/swagger'
import { z } from 'zod'
import { registerIntelligence, ollama } from '@devora/intelligence'
import { auth, audit, active } from './auth.ts'
import { cloud } from './cloud.ts'
import { Fault, type Config } from './config.ts'
import type { Database } from './db.ts'
import { runtime, editSchema, filePath, writeSchema, gitSchema } from './runtime.ts'
import { createSchema } from './templates.ts'
import { interactive } from './interactive.ts'

const resource = '/api/v1/workspaces'
const base = resource + '/:id'
const idOf = (req: FastifyRequest) => z.object({ id: z.uuid() }).parse(req.params).id
const bodySchema = (schema: z.ZodType) => ({
  schema: { body: z.toJSONSchema(schema, { target: 'draft-7', unrepresentable: 'any' }) },
})

export async function build(cfg: Config, db: Database) {
  const app = Fastify({
    bodyLimit: 2 * 1024 * 1024,
    requestTimeout: 15000,
    logController: new Fastify.LogController({ disableRequestLogging: true }),
    logger:
      cfg.NODE_ENV === 'test'
        ? false
        : { level: 'info', redact: ['req.headers', 'req.body', 'res.headers'] },
    ajv: { customOptions: { removeAdditional: false, strict: false } },
  })
  await app.register(cookie)
  await app.register(limiter, { max: 600, timeWindow: '1 minute' })
  await app.register(ws, {
    options: { maxPayload: cfg.ENABLE_LSP ? 1048576 : 65536, perMessageDeflate: false },
  })
  await app.register(swagger, {
    openapi: {
      info: { title: 'Devora Core', version: '1.0.0' },
      components: {
        securitySchemes: { session: { type: 'apiKey', in: 'cookie', name: 'devora' } },
      },
      security: [{ session: [] }],
    },
  })
  app.setErrorHandler((err, req, reply) => {
    const code =
      err instanceof z.ZodError
        ? 400
        : err instanceof Error && 'statusCode' in err
          ? Number(err.statusCode)
          : 500
    const status = code >= 400 && code <= 599 ? code : 500
    if (status >= 500)
      app.log.error(
        {
          requestId: req.id,
          route: req.routeOptions.url,
          status,
          errorType: err instanceof Error ? err.name : 'Unknown',
        },
        'Request failed',
      )
    reply.code(status).send({
      error:
        err instanceof Fault
          ? err.message
          : status === 429
            ? 'Rate limit reached'
            : status < 500
              ? 'Invalid request'
              : 'Service unavailable',
      requestId: req.id,
    })
  })
  const github = cfg.GITHUB_APP_ID
    ? (await import('@devora/github')).createGitHub({
        appId: cfg.GITHUB_APP_ID,
        appSlug: cfg.GITHUB_APP_SLUG!,
        privateKey: await readFile(cfg.GITHUB_PRIVATE_KEY_FILE!, 'utf8'),
        webhookSecret: cfg.GITHUB_WEBHOOK_SECRET!,
        db,
      })
    : undefined
  auth(app, db, cfg, github?.link)
  github?.register(app, (req) => req.actor.id)
  const rt = runtime(db, cfg),
    manager = cloud(db, cfg, rt, github?.archive)
  operations(app, db, cfg, manager, rt)
  const owned = async (req: FastifyRequest) => manager.owned(req.actor.id, idOf(req))
  const schedule = () =>
    void manager.schedule().catch(() => app.log.error('Scheduler cycle failed'))
  app.get('/health', async () => {
    await db.query('SELECT 1 FROM settings')
    return { status: 'ok', version: 'v1' }
  })
  app.get('/api/v1/openapi.json', async () => app.swagger())
  app.get(resource, async (req) => ({ workspaces: await manager.list(req.actor.id) }))
  app.post(resource, bodySchema(createSchema), async (req, reply) => {
    const key = z
      .string()
      .regex(/^[\w-]{1,100}$/)
      .optional()
      .parse(req.headers['idempotency-key'])
    const result = await manager.create(req.actor.id, createSchema.parse(req.body), key)
    schedule()
    return reply.code(202).send(result)
  })
  app.get(base, async (req) => {
    const id = idOf(req)
    const result = (await manager.list(req.actor.id)).find((w) => w.id === id)
    if (!result) throw new Fault(404, 'Workspace not found')
    return result
  })
  for (const action of ['start', 'stop', 'suspend', 'resume', 'restart']) {
    app.post(base + '/' + action, async (req) => {
      const result = await manager.operate(req.actor.id, idOf(req), action)
      schedule()
      return result
    })
  }
  app.delete(base, async (req) => {
    const result = await manager.operate(
      req.actor.id,
      idOf(req),
      'delete',
      z.object({ name: z.string() }).parse(req.body).name,
    )
    schedule()
    return result
  })
  app.get(base + '/events', async (req) => {
    const w = await manager.owned(req.actor.id, idOf(req), false)
    const { after } = z
      .object({ after: z.coerce.number().int().nonnegative().default(0) })
      .parse(req.query)
    return {
      events: (
        await db.query(
          'SELECT sequence,state,created_at FROM workspace_events WHERE workspace_id=$1 AND sequence>$2 ORDER BY sequence LIMIT 200',
          [w.id, after],
        )
      ).rows,
    }
  })
  app.get(base + '/files', async (req) => {
    const w = await owned(req)
    const { path, offset } = z
      .object({
        path: z.union([z.literal(''), filePath]).default(''),
        offset: z.coerce.number().int().min(0).max(1000000).default(0),
      })
      .parse(req.query)
    return rt.files(w.id, path, offset)
  })
  app.put(base + '/files', bodySchema(writeSchema), async (req) => {
    const w = await owned(req)
    const { path, content, revision } = writeSchema.parse(req.body)
    return rt.write(w.id, path, content, revision)
  })
  app.post(base + '/files', bodySchema(editSchema), async (req) => {
    const w = await owned(req)
    const input = editSchema.parse(req.body)
    const result = await rt.edit(w.id, input)
    await audit(db, req.actor.id, 'file.' + input.action, w.id)
    return result
  })
  app.get(
    base + '/search',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req) => {
      const w = await owned(req)
      const { q } = z.object({ q: z.string().trim().min(1).max(120) }).parse(req.query)
      const matches: { path: string; line: number; text: string }[] = []
      const folders = ['']
      let scanned = 0,
        bytes = 0
      const limit = rt.docker ? 40 : 300
      while (folders.length && matches.length < 100 && scanned < limit && bytes < 4194304) {
        const dir = folders.shift()!
        scanned++
        for (const f of (await rt.list(w.id, dir)).entries) {
          if (['.git', 'node_modules', 'dist', '.venv', 'vendor'].includes(f.name)) continue
          if (f.kind === 'directory') {
            folders.push(f.path)
            continue
          }
          if (scanned++ >= limit || matches.length >= 100 || bytes >= 4194304) break
          const file = await rt.read(w.id, f.path).catch(() => null)
          if (!file) continue
          bytes += Buffer.byteLength(file.content)
          let line = 0
          for (const text of file.content.split('\n')) {
            line++
            if (text.toLowerCase().includes(q.toLowerCase()))
              matches.push({ path: f.path, line, text: text.slice(0, 240) })
            if (matches.length >= 100) break
          }
        }
      }
      return { matches, truncated: matches.length >= 100 || scanned >= limit || bytes >= 4194304 }
    },
  )
  app.post(base + '/git', bodySchema(gitSchema), async (req) => {
    const w = await owned(req)
    const input = gitSchema.parse(req.body)
    const remote = ['push', 'pull', 'fetch'].includes(input.action)
    if (remote && !w.repository) throw new Fault(409, 'No connected repository')
    const result = await rt.compute(
      w.id,
      '/git',
      'POST',
      remote
        ? { ...input, repository: w.repository, branch: input.branch ?? w.branch ?? '' }
        : input,
    )
    await audit(db, req.actor.id, 'git.' + input.action, w.id)
    return result
  })
  registerIntelligence(app, {
    db,
    enableMock: cfg.ENABLE_MOCK_AI,
    providers: cfg.DEVORA_OLLAMA_MODE
      ? [ollama(cfg.DEVORA_OLLAMA_MODE, cfg.DEVORA_OLLAMA_PORT!, cfg.DEVORA_OLLAMA_TOKEN!)]
      : undefined,
    read: rt.read,
    write: rt.write,
    list: rt.list,
    authorize: async (req, id) => {
      if (!(await active(db, req.actor.session, req.actor.id)))
        throw new Fault(401, 'Session ended')
      await manager.owned(req.actor.id, id)
      return req.actor.id
    },
  })
  interactive(app, cfg, db, manager, rt)
  app.addHook('onReady', async () => {
    await manager.recover()
    schedule()
  })
  const tick = setInterval(schedule, 3000)
  const sweep = setInterval(
    () => void manager.expire().catch(() => app.log.error('Expiry failed')),
    30000,
  )
  app.addHook('onClose', async () => {
    clearInterval(tick)
    clearInterval(sweep)
    await manager.idle()
  })
  return { app, manager }
}
