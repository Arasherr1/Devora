import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import {
  client,
  actor,
  branch,
  expiration,
  forbidden,
  fullName,
  id,
  identifier,
  IntegrationError,
  invalid,
  sha,
  type Config,
} from './client.ts'

const installation = z.object({ id, app_id: id, suspended_at: expiration.nullable() })
const repository = z.object({
  id,
  full_name: fullName,
  private: z.boolean(),
  default_branch: z.string().max(255),
  permissions: z.object({ push: z.boolean() }).optional(),
})
const grant = z.object({
  repo_id: identifier,
  installation_id: identifier,
  github_id: identifier,
  login: actor.shape.login,
  full_name: fullName,
  can_push: z.boolean(),
})
const credential = z.object({
  token: z.string().min(1).max(2048),
  expires_at: expiration,
  permissions: z.record(z.string(), z.string()),
  repositories: z.array(z.object({ id, full_name: fullName })).length(1),
})
const permission = z.object({ permission: z.enum(['admin', 'write', 'read', 'none']), user: actor })
const pull = z.object({ number: id, state: z.enum(['open', 'closed']), merged: z.boolean() })
const params = z.object({ repoId: identifier })
const proposal = z
  .object({
    head: branch,
    base: branch,
    title: z.string().trim().min(1).max(200),
    body: z.string().max(8192).optional(),
    confirmRepository: fullName,
  })
  .strict()
  .refine((s) => s.head !== s.base)
const contract = (shape: z.ZodType) =>
  z.toJSONSchema(shape, { target: 'draft-7', unrepresentable: 'any' })
const output = {
  repositories: contract(
    z.object({
      repositories: z.array(
        z.object({
          id: identifier,
          fullName,
          private: z.boolean(),
          defaultBranch: z.string(),
          canPush: z.boolean(),
        }),
      ),
      installationUrl: z.string(),
    }),
  ),
  branches: contract(z.object({ branches: z.array(branch) })),
  pull: contract(pull.extend({ url: z.string() })),
}
const activeGrant = `FROM github_repository_grants AS g
 JOIN identities AS i ON i.user_id=g.user_id AND i.provider='github' AND i.subject=g.github_id::text
 JOIN users AS u ON u.id=g.user_id
 WHERE g.user_id=$1 AND g.app_id=$2 AND g.expires_at>now() AND NOT u.suspended`
const digest = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')
type Scope = 'contents' | 'pulls' | 'publish'

export function createGitHub(config: Config) {
  const api = client(config)
  const { db, appId, appSlug } = config
  async function link(userId: string, userToken: string, githubUserId: string): Promise<number> {
    const signal = AbortSignal.timeout(20000)
    const subject = identifier.parse(githubUserId)
    const identity = await db.query(
      "SELECT 1 FROM identities WHERE provider='github' AND user_id=$1 AND subject=$2",
      [userId, subject],
    )
    if (!identity.rows.length) return forbidden()
    // Replace the user's grant snapshot only after verifying identity. Never persist the OAuth credential.
    await db.query('DELETE FROM github_repository_grants WHERE user_id=$1', [userId])
    const user = await api.json(actor, '/user', userToken, signal)
    if (String(user.id) !== subject) return forbidden()
    const installations = [] as z.infer<typeof installation>[]
    for (let page = 1; page <= 3; page++) {
      const batch = await api.json(
        z.object({ installations: z.array(installation).max(100) }),
        '/user/installations?per_page=100&page=' + page,
        userToken,
        signal,
      )
      installations.push(
        ...batch.installations.filter((i) => String(i.app_id) === appId && !i.suspended_at),
      )
      if (batch.installations.length < 100) break
    }
    const grants = new Map<number, object>()
    // Hard ceiling per sync. Additional pages and installations are intentionally not granted.
    let pages = 0
    for (const item of installations) {
      for (let page = 1; pages < 12 && grants.size < 500; page++) {
        pages++
        const result = await api.json(
          z.object({ repositories: z.array(repository).max(100) }),
          '/user/installations/' + item.id + '/repositories?per_page=100&page=' + page,
          userToken,
          signal,
        )
        for (const repo of result.repositories) {
          grants.set(repo.id, {
            installation_id: item.id,
            repo_id: repo.id,
            full_name: repo.full_name,
            is_private: repo.private,
            default_branch: repo.default_branch,
            can_push: repo.permissions?.push === true,
          })
          if (grants.size >= 500) break
        }
        if (result.repositories.length < 100) break
      }
    }
    if (!grants.size) return 0
    const { rows } = await db.query(
      `
      INSERT INTO github_repository_grants(user_id,github_id,login,app_id,installation_id,repo_id,full_name,is_private,default_branch,can_push,expires_at)
      SELECT $1,$2,$3,$4,installation_id,repo_id,full_name,is_private,default_branch,can_push,now()+interval '15 minutes'
      FROM jsonb_to_recordset($5::jsonb) AS r(installation_id bigint,repo_id bigint,full_name text,is_private boolean,default_branch text,can_push boolean)
      ON CONFLICT DO NOTHING RETURNING repo_id`,
      [userId, subject, user.login, appId, JSON.stringify([...grants.values()])],
    )
    return rows.length
  }

  async function authorized(userId: string, repoId: string) {
    identifier.parse(repoId)
    const row = (
      await db.query(
        `SELECT g.repo_id::text,g.installation_id::text,g.github_id::text,g.login,g.full_name,g.can_push
      ${activeGrant} AND g.repo_id=$3`,
        [userId, appId, repoId],
      )
    ).rows[0]
    if (!row) return forbidden()
    return grant.parse(row)
  }

  async function scoped<T>(
    userId: string,
    repoId: string,
    scope: Scope,
    fn: (repo: string, token: string, signal: AbortSignal) => Promise<T>,
    confirmation?: string,
  ) {
    const current = await authorized(userId, repoId)
    const name = current.full_name
    if (scope === 'publish' && (!current.can_push || confirmation !== name)) return forbidden()
    const signal = AbortSignal.timeout(25000)
    const jwt = api.jwt()
    const path = '/app/installations/' + current.installation_id
    const target = await api.json(installation, path, jwt, signal)
    if (
      String(target.id) !== current.installation_id ||
      String(target.app_id) !== appId ||
      target.suspended_at
    )
      return forbidden()
    const requested: Record<string, string> = { contents: 'read' }
    if (scope !== 'contents') requested.pull_requests = scope === 'publish' ? 'write' : 'read'
    const envelope = await api.json(
      z.object({ token: credential.shape.token }).passthrough(),
      path + '/access_tokens',
      jwt,
      signal,
      'POST',
      {
        repository_ids: [Number(repoId)],
        permissions: requested,
      },
    )
    try {
      const parsed = credential.safeParse(envelope)
      if (!parsed.success) return forbidden()
      const ticket = parsed.data
      const lifetime = Date.parse(ticket.expires_at) - Date.now()
      const selected = ticket.repositories[0]
      if (
        lifetime < 30000 ||
        lifetime > 3660000 ||
        String(selected.id) !== repoId ||
        selected.full_name !== name
      )
        return forbidden()
      const allowed: Record<string, string> = { ...requested, metadata: 'read' }
      if (
        Object.entries(ticket.permissions).some(([key, value]) => allowed[key] !== value) ||
        Object.keys(requested).some((key) => ticket.permissions[key] !== requested[key])
      )
        return forbidden()
      // A repository-visible App installation alone does not establish the user's current rights.
      const access = await api.json(
        permission,
        '/repos/' + name + '/collaborators/' + current.login + '/permission',
        ticket.token,
        signal,
      )
      if (
        String(access.user.id) !== current.github_id ||
        access.permission === 'none' ||
        (scope === 'publish' && !['write', 'admin'].includes(access.permission))
      )
        return forbidden()
      const latest = await authorized(userId, repoId)
      if (
        latest.installation_id !== current.installation_id ||
        latest.full_name !== name ||
        latest.github_id !== current.github_id ||
        (scope === 'publish' && !latest.can_push)
      )
        return forbidden()
      return await fn(name, ticket.token, signal)
    } finally {
      await api.revoke(envelope.token)
    }
  }

  async function archive(userId: string, repoId: string, ref: string): Promise<Uint8Array> {
    const selected = branch.parse(ref)
    return scoped(userId, repoId, 'contents', async (repo, token, signal) => {
      const result = await api.json(
        z.object({ name: branch, commit: z.object({ sha }) }),
        '/repos/' + repo + '/branches/' + encodeURIComponent(selected),
        token,
        signal,
      )
      if (result.name !== selected) return invalid()
      return api.download(repo, result.commit.sha, token, signal)
    })
  }

  function register(app: FastifyInstance, principal: (req: FastifyRequest) => string) {
    const root = '/api/v1/github/repositories'
    const resource = root + '/:repoId'
    app.get(root, { schema: { response: { 200: output.repositories } } }, async (req) => {
      const { rows } = await db.query(
        `SELECT g.repo_id::text AS id,g.full_name AS "fullName",g.is_private AS private,g.default_branch AS "defaultBranch",g.can_push AS "canPush"
        ${activeGrant} ORDER BY lower(g.full_name) LIMIT 500`,
        [principal(req), appId],
      )
      return {
        repositories: rows,
        installationUrl: 'https://github.com/apps/' + appSlug + '/installations/new',
      }
    })
    app.get(
      resource + '/branches',
      { schema: { params: contract(params), response: { 200: output.branches } } },
      async (req) => {
        const { repoId } = params.parse(req.params)
        const { page } = z
          .object({ page: z.coerce.number().int().min(1).max(1000).default(1) })
          .strict()
          .parse(req.query)
        return scoped(principal(req), repoId, 'contents', async (repo, token, signal) => {
          const rows = await api.json(
            z.array(z.object({ name: z.string().max(255) })).max(100),
            '/repos/' + repo + '/branches?per_page=100&page=' + page,
            token,
            signal,
          )
          return {
            branches: rows.map((r) => r.name).filter((name) => branch.safeParse(name).success),
          }
        })
      },
    )
    app.get(
      resource + '/pulls/:number',
      {
        schema: {
          params: contract(params.extend({ number: identifier })),
          response: { 200: output.pull },
        },
      },
      async (req) => {
        const { repoId, number } = params.extend({ number: identifier }).parse(req.params)
        return scoped(principal(req), repoId, 'pulls', async (repo, token, signal) => {
          const result = await api.json(pull, '/repos/' + repo + '/pulls/' + number, token, signal)
          if (String(result.number) !== number) return invalid()
          return { ...result, url: 'https://github.com/' + repo + '/pull/' + number }
        })
      },
    )
    app.post(
      resource + '/pulls',
      {
        bodyLimit: 32768,
        schema: {
          params: contract(params),
          body: contract(proposal),
          response: { 201: output.pull },
        },
      },
      async (req, reply) => {
        const { repoId } = params.parse(req.params)
        const user = principal(req)
        const { head, base, title, body, confirmRepository } = proposal.parse(req.body)
        const result = await scoped(
          user,
          repoId,
          'publish',
          async (repo, token, signal) => {
            const intent = [user, repoId, digest(JSON.stringify([repo, head, base, title, body]))]
            const claim = await db.query(
              `INSERT INTO github_publications(user_id,repo_id,fingerprint,state)
          VALUES ($1,$2,$3,'requested') ON CONFLICT DO NOTHING RETURNING repo_id`,
              intent,
            )
            if (!claim.rows.length)
              throw new IntegrationError(
                409,
                'Duplicate publication. Inspect GitHub before retrying.',
              )
            try {
              const created = await api.json(
                pull,
                '/repos/' + repo + '/pulls',
                token,
                signal,
                'POST',
                { head, base, title, body },
              )
              await db.query(
                `UPDATE github_publications SET state='confirmed',pull_number=$4
            WHERE user_id=$1 AND repo_id=$2 AND fingerprint=$3`,
                [...intent, created.number],
              )
              return { ...created, url: 'https://github.com/' + repo + '/pull/' + created.number }
            } catch (error) {
              await db.query(
                `UPDATE github_publications SET state='uncertain'
            WHERE user_id=$1 AND repo_id=$2 AND fingerprint=$3`,
                intent,
              )
              throw error
            }
          },
          confirmRepository,
        )
        return reply.code(201).send(result)
      },
    )

    app.register(async (webhook) => {
      webhook.removeContentTypeParser('application/json')
      webhook.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, done) =>
        done(null, body),
      )
      webhook.post('/api/v1/github/webhook', { bodyLimit: 1024 * 1024 }, async (req, reply) => {
        const raw = req.body
        const signature = req.headers['x-hub-signature-256']
        const delivery = z.uuid().parse(req.headers['x-github-delivery'])
        if (
          !Buffer.isBuffer(raw) ||
          typeof signature !== 'string' ||
          !/^sha256=[a-f0-9]{64}$/.test(signature)
        )
          return forbidden()
        const expected = createHmac('sha256', config.webhookSecret).update(raw).digest()
        if (!timingSafeEqual(expected, Buffer.from(signature.slice(7), 'hex'))) return forbidden()
        let body: unknown
        try {
          body = JSON.parse(raw.toString('utf8'))
        } catch {
          throw new IntegrationError(400, 'Invalid webhook')
        }
        const payload = z
          .object({
            action: z.string().optional(),
            installation: z.object({ id }).optional(),
            sender: z.object({ id }).optional(),
            repositories_removed: z.array(z.unknown()).optional(),
          })
          .parse(body)
        // Never grant privileges from a webhook. Event headers are outside the HMAC.
        const revokeInstallation =
          payload.repositories_removed?.length ||
          [
            'deleted',
            'suspend',
            'removed',
            'member_removed',
            'privatized',
            'transferred',
            'renamed',
          ].includes(payload.action ?? '')
        const installationId = revokeInstallation ? (payload.installation?.id ?? null) : null
        const userId = payload.action === 'revoked' ? (payload.sender?.id ?? null) : null
        const result = await db.query(
          `
          WITH delivered AS (
            INSERT INTO github_webhooks(delivery,digest) VALUES ($1,$2)
            ON CONFLICT DO NOTHING RETURNING delivery
          ), revoked AS (
            DELETE FROM github_repository_grants WHERE app_id=$3 AND
            (installation_id=$4 OR github_id=$5) AND EXISTS(SELECT 1 FROM delivered)
          )
          SELECT delivery FROM delivered`,
          [delivery, digest(raw), appId, installationId, userId],
        )
        return reply.code(202).send({ accepted: result.rows.length > 0 })
      })
    })
    async function purge() {
      await db.query('DELETE FROM github_repository_grants WHERE expires_at<=now()')
      await db.query("DELETE FROM github_webhooks WHERE received_at<now()-interval '8 days'")
      await db.query("DELETE FROM github_publications WHERE created_at<now()-interval '30 days'")
    }
    const cleanup = () => purge().catch(() => app.log.warn('GitHub retention job failed'))
    const timer = setInterval(cleanup, 300000).unref()
    app.addHook('onReady', cleanup)
    app.addHook('onClose', async () => {
      clearInterval(timer)
    })
  }
  return { register, link, archive }
}
