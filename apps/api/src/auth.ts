import { createHash, randomBytes } from 'node:crypto'
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import { z } from 'zod'
import { Fault, type Config } from './config.ts'
import type { Database, Query } from './db.ts'

export const token = () => randomBytes(32).toString('base64url')
const digest = (s: string) => createHash('sha256').update(s).digest('base64url')
type Actor = {
  id: string
  name: string
  role: 'user' | 'admin'
  theme: 'dark' | 'light'
  session: string
}
declare module 'fastify' {
  interface FastifyRequest {
    actor: Actor
  }
}
export async function audit(db: Query, user: string, action: string, target?: string) {
  await db.query('INSERT INTO audit(actor,action,target) VALUES ($1,$2,$3)', [
    user,
    action,
    target ?? null,
  ])
}
export async function active(db: Database, id: string, user: string) {
  return !!(
    await db.query(
      'SELECT 1 FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.id=$1 AND s.user_id=$2 AND NOT u.suspended AND expires_at>now()',
      [id, user],
    )
  ).rows[0]
}
export function auth(
  app: FastifyInstance,
  db: Database,
  cfg: Config,
  link?: (userId: string, token: string, githubId: string) => Promise<number>,
) {
  const prefix = '/api/v1'
  const secure = cfg.STUDIO_ORIGIN.startsWith('https:')
  const key = secure ? '__Host-devora' : 'devora'
  const options = { httpOnly: true, secure, path: '/', sameSite: 'lax' as const }
  const github = !!cfg.GITHUB_CLIENT_ID
  const info = {
    local: cfg.ENABLE_LOCAL_AUTH,
    githubApp: !!link,
    github,
    runtime: cfg.RUNTIME,
    preview: cfg.ENABLE_PREVIEW,
    previewPort: cfg.ENABLE_PREVIEW ? cfg.LOCAL_PREVIEW_PORT : undefined,
    lsp: cfg.ENABLE_LSP && cfg.RUNTIME === 'docker',
  }
  const csrf = (req: FastifyRequest) => digest('csrf:' + req.cookies[key])
  function describe(req: FastifyRequest) {
    if (!req.actor) return { ...info, user: null }
    const { id, name, role, theme } = req.actor
    return { ...info, user: { id, name, role, theme }, csrf: csrf(req) }
  }
  app.addHook('onRequest', async (req, reply) => {
    reply
      .header('cache-control', 'no-store')
      .header('x-content-type-options', 'nosniff')
      .header('referrer-policy', 'no-referrer')
      .header('x-request-id', req.id)
    const route = req.routeOptions.url
    if (link && route === prefix + '/github/webhook' && req.method === 'POST') return
    const write = !['GET', 'HEAD'].includes(req.method)
    if (
      (write || req.headers.upgrade || req.headers.origin) &&
      req.headers.origin !== cfg.STUDIO_ORIGIN
    )
      throw new Fault(403, 'Invalid origin')
    if (!route || route === '/health' || route.startsWith(prefix + '/auth/')) return
    const session = req.cookies[key]
    if (session) {
      const row = (
        await db.query<Actor>(
          'SELECT u.id,u.name,u.role,u.theme,s.id AS session FROM users u JOIN sessions s ON u.id=s.user_id WHERE s.digest=$1 AND s.expires_at>now() AND NOT u.suspended',
          [digest(session)],
        )
      ).rows[0]
      if (row) req.actor = row
    }
    if (route === prefix + '/session' && !write) return
    if (!req.actor) throw new Fault(401, 'Sign in required')
    if (write && req.headers['x-csrf-token'] !== csrf(req))
      throw new Fault(403, 'Missing or incorrect CSRF token')
  })
  async function issue(req: FastifyRequest, reply: FastifyReply, user: string, q: Query = db) {
    const value = token()
    const previous = req.cookies[key]
    if (previous) await q.query('DELETE FROM sessions WHERE digest=$1', [digest(previous)])
    await q.query(
      "INSERT INTO sessions(user_id,digest,device,expires_at) VALUES ($1,$2,$3,now()+interval '7 days')",
      [user, digest(value), (req.headers['user-agent'] ?? 'Unknown').slice(0, 160)],
    )
    await audit(q, user, 'session.created')
    reply.setCookie(key, value, { ...options, maxAge: 604800 })
  }
  app.get(prefix + '/session', async (req) => describe(req))
  app.post(
    prefix + '/auth/local',
    { config: { rateLimit: { max: 8, timeWindow: '1 minute' } } },
    async (req, reply) => {
      if (!cfg.ENABLE_LOCAL_AUTH) throw new Fault(404, 'Local accounts disabled')
      await db.transaction(async (q) => {
        const user = (
          await q.query<{ id: string }>(
            "INSERT INTO users(name) VALUES ('Local Developer') RETURNING id",
          )
        ).rows[0]
        await issue(req, reply, user.id, q)
      })
      return { ok: true }
    },
  )
  const callback = cfg.STUDIO_ORIGIN + prefix + '/auth/github/callback'
  app.get(prefix + '/auth/github', async (_req, reply) => {
    if (!github) throw new Fault(503, 'GitHub sign-in is not configured')
    const state = token(),
      verifier = token()
    await db.query("INSERT INTO oauth_states VALUES ($1,$2,now()+interval '10 minutes')", [
      digest(state),
      verifier,
    ])
    reply.setCookie('devora_flow', state, { ...options, maxAge: 600 })
    return reply.redirect(
      'https://github.com/login/oauth/authorize?' +
        new URLSearchParams({
          client_id: cfg.GITHUB_CLIENT_ID!,
          redirect_uri: callback,
          ...(link ? {} : { scope: 'read:user' }),
          state,
          code_challenge: digest(verifier),
          code_challenge_method: 'S256',
        }),
    )
  })
  app.get(prefix + '/auth/github/callback', async (req, reply) => {
    const { state, code } = z
      .object({ state: z.string().length(43), code: z.string().min(1).max(512) })
      .parse(req.query)
    if (!github || req.cookies.devora_flow !== state) throw new Fault(403, 'Invalid login state')
    const flow = (
      await db.query<{ verifier: string }>(
        'DELETE FROM oauth_states WHERE digest=$1 AND expires_at>now() RETURNING verifier',
        [digest(state)],
      )
    ).rows[0]
    reply.clearCookie('devora_flow', options)
    if (!flow) throw new Fault(403, 'Login expired')
    const exchange = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      signal: AbortSignal.timeout(10000),
      redirect: 'error',
      headers: { Accept: 'application/json' },
      body: new URLSearchParams({
        client_id: cfg.GITHUB_CLIENT_ID!,
        client_secret: cfg.GITHUB_CLIENT_SECRET!,
        code,
        redirect_uri: callback,
        code_verifier: flow.verifier,
      }),
    })
    const credentials = z.object({ access_token: z.string() }).safeParse(await exchange.json())
    if (!exchange.ok || !credentials.success) throw new Fault(401, 'GitHub rejected login')
    const account = await fetch('https://api.github.com/user', {
      signal: AbortSignal.timeout(10000),
      redirect: 'error',
      headers: { Authorization: 'Bearer ' + credentials.data.access_token },
    })
    if (!account.ok) throw new Fault(401, 'Unable to verify GitHub account')
    const { id, login } = z
      .object({ id: z.number().int().positive(), login: z.string().min(1).max(80) })
      .parse(await account.json())
    const userId = await db.transaction(async (q) => {
      const identity = (
        await q.query<{ id: string; suspended: boolean }>(
          "SELECT u.id,u.suspended FROM identities i JOIN users u ON i.user_id=u.id WHERE provider='github' AND subject=$1",
          [String(id)],
        )
      ).rows[0]
      if (identity?.suspended) throw new Fault(403, 'Account suspended')
      const user =
        identity ??
        (await q.query<{ id: string }>('INSERT INTO users(name) VALUES ($1) RETURNING id', [login]))
          .rows[0]
      if (!identity)
        await q.query("INSERT INTO identities VALUES ('github',$1,$2)", [String(id), user.id])
      await issue(req, reply, user.id, q)
      return user.id
    })
    if (link) {
      try {
        await link(userId, credentials.data.access_token, String(id))
      } catch {
        await db.query('DELETE FROM github_repository_grants WHERE user_id=$1', [userId])
        await audit(db, userId, 'github.link_failed')
      }
    }
    return reply.redirect(cfg.STUDIO_ORIGIN)
  })
  app.patch(prefix + '/session', async (req) => {
    const body = z
      .object({
        theme: z.enum(['light', 'dark']).optional(),
        name: z.string().trim().min(1).max(80).optional(),
      })
      .strict()
      .parse(req.body)
    await db.query('UPDATE users SET name=COALESCE($1,name),theme=COALESCE($2,theme) WHERE id=$3', [
      body.name ?? null,
      body.theme ?? null,
      req.actor.id,
    ])
    await audit(db, req.actor.id, 'account.updated')
    Object.assign(req.actor, body)
    return describe(req)
  })
  app.get(prefix + '/sessions', async (req) => ({
    sessions: (
      await db.query(
        'SELECT id,device,created_at AS "createdAt",id=$1 AS current FROM sessions WHERE user_id=$2 AND expires_at>now() ORDER BY created_at DESC LIMIT 50',
        [req.actor.session, req.actor.id],
      )
    ).rows,
  }))
  app.delete(prefix + '/sessions/:id', async (req) => {
    const { id } = z.object({ id: z.uuid() }).parse(req.params)
    await db.query('DELETE FROM sessions WHERE id=$1 AND user_id=$2', [id, req.actor.id])
    await audit(db, req.actor.id, 'session.revoked', id)
    return { ok: true }
  })
  app.post(prefix + '/logout', async (req, reply) => {
    await db.query('DELETE FROM sessions WHERE id=$1', [req.actor.session])
    await audit(db, req.actor.id, 'session.ended')
    reply.clearCookie(key, options)
    return { ok: true }
  })
  app.get(prefix + '/account/export', async (req) => {
    const { id, name, theme } = req.actor
    return {
      id,
      name,
      theme,
      identities: (await db.query('SELECT provider,subject FROM identities WHERE user_id=$1', [id]))
        .rows,
      workspaces: (
        await db.query(
          'SELECT id,name,template,profile,created_at FROM workspaces WHERE user_id=$1',
          [id],
        )
      ).rows,
      audit: (
        await db.query(
          'SELECT action,target,created_at FROM audit WHERE actor=$1 ORDER BY sequence DESC LIMIT 500',
          [id],
        )
      ).rows,
    }
  })
  app.delete(prefix + '/account', async (req, reply) => {
    z.object({ confirm: z.literal('DELETE') })
      .strict()
      .parse(req.body)
    await db.transaction(async (q) => {
      if (
        (await q.query('SELECT 1 FROM workspaces WHERE user_id=$1 LIMIT 1', [req.actor.id])).rows
          .length
      )
        throw new Fault(409, 'Delete workspaces first')
      await audit(q, req.actor.id, 'account.deleted')
      await q.query('DELETE FROM users WHERE id=$1', [req.actor.id])
    })
    reply.clearCookie(key, options)
    return { ok: true }
  })
}
