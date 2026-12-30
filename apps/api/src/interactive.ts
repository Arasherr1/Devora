import { randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { WebSocket, WebSocketServer } from 'ws'
import { createServer } from 'node:http'
import { extname } from 'node:path'
import { z } from 'zod'
import { active, token, audit } from './auth.ts'
import { type Config, Fault } from './config.ts'
import type { Database } from './db.ts'
import type { Cloud } from './cloud.ts'
import { computeUrl, type Runtime } from './runtime.ts'

type Grant = {
  run: string
  user: string
  session: string
  id: string
  port: number
  expires: number
}
const mime: Record<string, string> = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
}
const params = z.object({ id: z.uuid() })
function bridge(
  socket: WebSocket,
  target: string,
  cfg: Config,
  check: (activity: boolean) => Promise<boolean>,
) {
  const backend = new WebSocket(target, {
    headers: { Authorization: 'Bearer ' + cfg.COMPUTE_TOKEN },
    handshakeTimeout: 15000,
    maxPayload: target.includes('/lsp?') ? 1048576 : 262144,
    perMessageDeflate: false,
  })
  let input = false
  const close = () => {
    clearInterval(timer)
    socket.close()
    backend.close()
  }
  const timer = setInterval(() => {
    const active = input
    input = false
    void check(active)
      .then((ok) => {
        if (!ok) close()
      })
      .catch(close)
  }, 5000)
  const send = (to: WebSocket, data: Buffer, binary: boolean) => {
    if (
      (data.byteLength > 65536 && to === backend && !target.includes('/lsp?')) ||
      to.readyState !== WebSocket.OPEN ||
      to.bufferedAmount > 524288
    )
      return close()
    to.send(data, { binary })
  }
  socket.pause()
  backend.once('open', () => socket.resume())
  socket.on('message', (msg: Buffer, binary) => {
    input = true
    send(backend, msg, binary)
  })
  backend.on('message', (msg: Buffer, binary) => send(socket, msg, binary))
  for (const s of [backend, socket]) {
    s.once('close', close)
    s.on('error', close)
  }
}
export function interactive(
  app: FastifyInstance,
  cfg: Config,
  db: Database,
  manager: Cloud,
  rt: Runtime,
) {
  const hostPort = '127.0.0.1:' + cfg.LOCAL_PREVIEW_PORT
  const preview = 'http://' + hostPort
  const valid = async (g: Grant, activity = false) => {
    if (g.expires <= Date.now() || !(await active(db, g.session, g.user))) return false
    return (await manager.owned(g.user, g.id, true, activity)).run_id === g.run
  }
  const base = '/api/v1/workspaces/:id'
  const grants = new WeakMap<FastifyRequest, Grant>()
  async function authorize(req: FastifyRequest, id: string) {
    const w = await manager.owned(req.actor.id, id)
    grants.set(req, {
      id,
      run: w.run_id,
      session: req.actor.session,
      user: req.actor.id,
      expires: Infinity,
      port: 0,
    })
  }
  app.get(
    base + '/terminal',
    {
      websocket: true,
      preValidation: async (req) => {
        if (!rt.docker) throw new Fault(503, 'Terminal requires compute')
        const { id } = params.parse(req.params)
        z.object({ session: z.uuid() }).parse(req.query)
        await authorize(req, id)
        await audit(db, req.actor.id, 'terminal.attached', id)
      },
    },
    (socket, req) => {
      const { id } = params.parse(req.params)
      const { session } = z.object({ session: z.uuid() }).parse(req.query)
      bridge(socket, computeUrl + id + '/terminal?session=' + session, cfg, (activity) =>
        valid(grants.get(req)!, activity),
      )
    },
  )
  const lsp = z.object({ language: z.enum(['typescript', 'javascript']) }).strict()
  app.get(
    base + '/lsp',
    {
      websocket: true,
      preValidation: async (req) => {
        if (!rt.docker || !cfg.ENABLE_LSP) throw new Fault(503, 'Language service is disabled')
        const { id } = params.parse(req.params)
        lsp.parse(req.query)
        await authorize(req, id)
        await audit(db, req.actor.id, 'language.attached', id)
      },
    },
    (socket, req) => {
      const { id } = params.parse(req.params)
      const { language } = lsp.parse(req.query)
      bridge(socket, computeUrl + id + '/lsp?language=' + language, cfg, (activity) =>
        valid(grants.get(req)!, activity),
      )
    },
  )
  const ticketParams = params.extend({ ticketId: z.uuid() })
  const previewRequest = z.strictObject({ port: z.number().int().min(1024).max(65535) })
  const previewResponse = z.strictObject({
    id: z.uuid(),
    url: z.string().url(),
    expires: z.number().int().positive(),
  })
  const json = (schema: z.ZodType) => z.toJSONSchema(schema, { target: 'draft-7' })
  type Ticket = Grant & {
    ticketId: string
    connections: Set<WebSocket>
    controller: AbortController
  }
  const tickets = new Map<string, Ticket>()
  function revoke(key: string, g: Ticket) {
    tickets.delete(key)
    g.controller.abort()
    for (const connection of g.connections) connection.terminate()
  }
  app.delete(
    base + '/preview/:ticketId',
    {
      schema: {
        description:
          'Revoke one preview issued to this session. The ticket ID is distinct from the secret in the preview URL.',
        params: json(ticketParams),
        response: {
          204: { type: 'null', description: 'No active matching grant remains in this session.' },
        },
      },
    },
    async (req, reply) => {
      const { id, ticketId } = ticketParams.parse(req.params)
      await manager.owned(req.actor.id, id, false)
      for (const [key, g] of tickets) {
        if (
          g.ticketId === ticketId &&
          g.id === id &&
          g.session === req.actor.session &&
          g.user === req.actor.id
        ) {
          revoke(key, g)
          await audit(db, req.actor.id, 'preview.revoked', id)
          break
        }
      }
      return reply.code(204).send()
    },
  )
  app.post(
    base + '/preview',
    {
      schema: {
        description:
          'Issue a private ten-minute preview for the current run. The URL is a bearer capability. Expiry is Unix time in milliseconds.',
        params: json(params),
        body: json(previewRequest),
        response: { 200: json(previewResponse) },
      },
    },
    async (req) => {
      const { id } = params.parse(req.params)
      const { port } = previewRequest.parse(req.body)
      const w = await manager.owned(req.actor.id, id)
      if (!cfg.ENABLE_PREVIEW) throw new Fault(503, 'Local preview is disabled')
      let count = 0
      for (const [key, g] of tickets) {
        if (g.expires <= Date.now() || (g.id === id && g.run !== w.run_id)) revoke(key, g)
        else if (g.session === req.actor.session) count++
      }
      if (tickets.size >= 256 || count >= 8) throw new Fault(429, 'Preview limit reached')
      const key = token(),
        ticketId = randomUUID(),
        expires = Date.now() + 600000
      const ticket: Ticket = {
        ticketId,
        connections: new Set(),
        controller: new AbortController(),
        run: w.run_id,
        user: req.actor.id,
        session: req.actor.session,
        id,
        port,
        expires,
      }
      tickets.set(key, ticket)
      try {
        await audit(db, req.actor.id, 'preview.granted', id)
      } catch (error) {
        revoke(key, ticket)
        throw error
      }
      return { id: ticketId, url: preview + '/' + key + '/', expires }
    },
  )
  if (!cfg.ENABLE_PREVIEW) return
  const resolve = async (host?: string, url?: string) => {
    if (!url || host !== hostPort || !url.startsWith('/') || url.startsWith('//')) return
    const u = new URL(url, preview)
    const [, key, ...parts] = u.pathname.split('/')
    const g = tickets.get(key)
    if (!g || !(await valid(g)) || tickets.get(key) !== g) return
    if (
      parts.some((segment) => {
        const value = decodeURIComponent(segment)
        return (
          value === '.' ||
          value === '..' ||
          value.includes('\\') ||
          value.includes('/') ||
          value.includes('\0')
        )
      })
    )
      return
    const path = parts.join('/')
    return {
      path,
      g,
      key,
      target: computeUrl + g.id + '/preview/' + g.port + '/' + path + u.search,
    }
  }
  const server = createServer({ maxHeaderSize: 16384, requestTimeout: 15000 }, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader(
      'Content-Security-Policy',
      `sandbox allow-scripts; default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws://${hostPort}; frame-ancestors ${cfg.STUDIO_ORIGIN}; base-uri 'none'; form-action 'none'`,
    )
    try {
      if (req.method !== 'GET' || req.headers['service-worker']) throw new Error()
      const route = await resolve(req.headers.host, req.url)
      if (!route) throw new Error()
      if (!rt.docker) {
        const path = decodeURIComponent(route.path) || 'index.html'
        const file = await rt.read(route.g.id, path)
        route.g.controller.signal.throwIfAborted()
        res.setHeader('Content-Type', (mime[extname(path)] ?? 'text/plain') + '; charset=utf-8')
        return void res.end(file.content)
      }
      const response = await fetch(route.target, {
        headers: { Authorization: 'Bearer ' + cfg.COMPUTE_TOKEN },
        signal: AbortSignal.any([route.g.controller.signal, AbortSignal.timeout(15000)]),
        redirect: 'manual',
      })
      res.statusCode = response.status
      res.setHeader(
        'Content-Type',
        response.headers.get('content-type') ?? 'application/octet-stream',
      )
      let n = 0
      if (response.body)
        for await (const chunk of response.body) {
          route.g.controller.signal.throwIfAborted()
          n += chunk.byteLength
          if (n > 4 * 1024 * 1024 || res.destroyed || res.writableLength > 524288)
            return res.destroy()
          res.write(chunk)
        }
      res.end()
    } catch {
      if (res.headersSent) return res.destroy()
      res.writeHead(404).end()
    }
  })
  server.maxConnections = 32
  const sockets = new WebSocketServer({
    noServer: true,
    maxPayload: 65536,
    perMessageDeflate: false,
  })
  server.on('upgrade', async (req, socket, head) => {
    try {
      if (!rt.docker || !['null', preview].includes(req.headers.origin ?? '')) throw new Error()
      const route = await resolve(req.headers.host, req.url)
      if (!route) throw new Error()
      sockets.handleUpgrade(req, socket, head, (ws) => {
        if (tickets.get(route.key) !== route.g) return ws.terminate()
        route.g.connections.add(ws)
        ws.once('close', () => route.g.connections.delete(ws))
        bridge(ws, route.target, cfg, () => valid(route.g))
      })
    } catch {
      socket.destroy()
    }
  })
  app.addHook(
    'onReady',
    async () =>
      new Promise<void>((resolve, reject) => {
        server.once('error', reject)
        server.listen(cfg.LOCAL_PREVIEW_PORT, '127.0.0.1', resolve)
      }),
  )
  app.addHook('onClose', async () => {
    for (const [key, g] of tickets) revoke(key, g)
    for (const socket of sockets.clients) socket.terminate()
    sockets.close()
    server.closeAllConnections()
    server.close()
  })
}
