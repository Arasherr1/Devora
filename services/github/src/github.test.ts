import { createHmac, generateKeyPairSync, randomBytes, randomUUID, verify } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import Fastify from 'fastify'
import { z } from 'zod'
import { createGitHub } from './index.ts'

const db = new PGlite()
const secrets = {
  user: randomUUID(),
  installation: randomUUID(),
  webhook: randomBytes(32).toString('hex'),
}
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const user = randomUUID(),
  stranger = randomUUID()
const profile = { login: 'developer', id: 101 }
const installation = { id: 92, app_id: 405, suspended_at: null }
const repo = {
  id: 504,
  full_name: 'fixture/project',
  private: true,
  default_branch: 'main',
  permissions: { push: true },
}
const result = { number: 8, state: 'open', merged: false }
const sha = 'a'.repeat(40)
const archive = gzipSync('fixture')
const path = '/api/v1/github/repositories'
const resource = path + '/' + repo.id
const pull = { title: 'Tests', head: 'work', base: 'main', confirmRepository: repo.full_name }
const signedLocation =
  'https://codeload.github.com/fixture/project/legacy.tar.gz/' + sha + '?token=' + randomUUID()

function environment() {
  return {
    appId: '405',
    loginId: profile.id,
    repoId: repo.id,
    suspended: false,
    permission: 'write',
    location: signedLocation,
    tooLarge: false,
    missingRepo: false,
    streamTooLarge: false,
    badGrant: false,
    calls: [] as string[],
    tickets: [] as { repository_ids: number[]; permissions: Record<string, string> }[],
    published: 0,
    revocations: 0,
    transientErrors: 0,
    attemptedNetworkLeak: false,
    redirectLeaked: false,
    wrongIdentity: false,
    badSignature: false,
    rateLimited: false,
    publishUnavailable: false,
  }
}
let env = environment()
const transport: typeof fetch = async (input, options) => {
  const url = new URL(String(input))
  const auth = new Headers(options?.headers).get('authorization')
  const key = (options?.method ?? 'GET') + ' ' + url.pathname
  env.calls.push(key)
  if (url.origin === 'https://codeload.github.com') {
    if (auth || options?.redirect !== 'error' || options.credentials !== 'omit')
      env.redirectLeaked = true
    if (env.streamTooLarge) return new Response(new Uint8Array(8388609))
    return new Response(new Uint8Array(archive), {
      headers: env.tooLarge ? { 'content-length': '8388609' } : {},
    })
  }
  if (url.origin !== 'https://api.github.com' || options?.redirect !== 'manual')
    env.attemptedNetworkLeak = true
  if (url.pathname.startsWith('/user')) {
    if (auth !== 'Bearer ' + secrets.user) env.wrongIdentity = true
  } else if (url.pathname.startsWith('/app/')) {
    const [head, payload, signature] = auth!.slice(7).split('.')
    if (
      !verify(
        'RSA-SHA256',
        Buffer.from(head + '.' + payload),
        publicKey,
        Buffer.from(signature, 'base64url'),
      )
    )
      env.badSignature = true
  } else if (auth !== 'Bearer ' + secrets.installation) env.wrongIdentity = true
  switch (key) {
    case 'GET /user':
      return Response.json({ ...profile, id: env.loginId })
    case 'GET /user/installations':
      return Response.json({
        installations: [installation, { ...installation, id: 93, app_id: 406 }],
      })
    case 'GET /user/installations/92/repositories':
      return Response.json({
        repositories: [
          repo,
          {
            ...repo,
            id: 505,
            full_name: 'fixture/open',
            private: false,
            permissions: { push: false },
          },
        ],
      })
    case 'GET /app/installations/92':
      return Response.json({
        ...installation,
        app_id: Number(env.appId),
        suspended_at: env.suspended ? new Date().toISOString() : null,
      })
    case 'POST /app/installations/92/access_tokens': {
      const grant = JSON.parse(String(options?.body))
      env.tickets.push(grant)
      return Response.json({
        token: secrets.installation,
        expires_at: new Date(Date.now() + 600000).toISOString(),
        permissions: env.badGrant
          ? { contents: 'write' }
          : { metadata: 'read', ...grant.permissions },
        repositories: env.missingRepo ? undefined : [{ ...repo, id: env.repoId }],
      })
    }
    case 'DELETE /installation/token':
      env.revocations++
      return new Response(null, { status: 204 })
    case 'GET /repos/fixture/project/collaborators/developer/permission':
      return Response.json({ permission: env.permission, user: profile })
    case 'GET /repos/fixture/project/branches':
      if (env.rateLimited)
        return new Response('', { status: 429, headers: { 'retry-after': '60' } })
      if (env.transientErrors-- > 0) return new Response('', { status: 503 })
      return Response.json([{ name: 'main' }, { name: 'feature/code' }, { name: '../other' }])
    case 'GET /repos/fixture/project/branches/main':
      return Response.json({ name: 'main', commit: { sha } })
    case 'GET /repos/fixture/project/tarball/' + sha:
      return new Response(null, { status: 302, headers: { location: env.location } })
    case 'POST /repos/fixture/project/pulls':
      env.published++
      if (env.publishUnavailable) return new Response('', { status: 503 })
      return Response.json(result, { status: 201 })
    case 'GET /repos/fixture/project/pulls/8':
      return Response.json(result)
    default:
      return new Response('', { status: 404 })
  }
}

const options = {
  db,
  appId: '405',
  privateKey: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
  appSlug: 'fixture-app',
  webhookSecret: secrets.webhook,
  transport,
}
const github = createGitHub(options)
function setup(instance = github) {
  const server = Fastify()
  server.setErrorHandler((err, _req, reply) => {
    const code =
      err instanceof z.ZodError
        ? 400
        : err instanceof Error && 'statusCode' in err
          ? Number(err.statusCode)
          : 500
    return reply.code(Number(code)).send({ error: err instanceof Error ? err.message : 'failure' })
  })
  instance.register(server, (req) => (req.headers['x-test-user'] === stranger ? stranger : user))
  return server
}
const server = setup()

beforeAll(async () => {
  await db.exec(`CREATE TABLE users (id uuid PRIMARY KEY,suspended boolean DEFAULT false);
    CREATE TABLE identities (provider text,subject text,user_id uuid);
    INSERT INTO users(id) VALUES ('${user}'),('${stranger}');
    INSERT INTO identities VALUES ('github','101','${user}');`)
  await db.exec(await readFile(new URL('../schema.sql', import.meta.url), 'utf8'))
  await server.ready()
})
beforeEach(async () => {
  await db.exec('TRUNCATE github_repository_grants,github_webhooks,github_publications')
  env = environment()
  expect(await github.link(user, secrets.user, String(profile.id))).toBe(2)
})
afterAll(async () => {
  await server.close()
  await db.close()
})
function publish(payload: object = pull) {
  return server.inject({ method: 'POST', url: resource + '/pulls', payload })
}
function webhook(payload: string, delivery = randomUUID(), signed = payload) {
  const signature = 'sha256=' + createHmac('sha256', secrets.webhook).update(signed).digest('hex')
  return server.inject({
    method: 'POST',
    url: '/api/v1/github/webhook',
    payload,
    headers: {
      'content-type': 'application/json',
      'x-github-delivery': delivery,
      'x-hub-signature-256': signature,
    },
  })
}

describe('GitHub App against an injected transport', () => {
  it('binds grants to existing identity, rejects foreign access and expires metadata', async () => {
    const list = await server.inject({ url: path })
    expect(list.json().repositories).toEqual([
      {
        id: '505',
        private: false,
        fullName: 'fixture/open',
        defaultBranch: 'main',
        canPush: false,
      },
      { id: '504', private: true, fullName: repo.full_name, defaultBranch: 'main', canPush: true },
    ])
    expect(list.body).not.toContain(secrets.user)
    expect(
      (await server.inject({ url: path, headers: { 'x-test-user': stranger } })).json()
        .repositories,
    ).toEqual([])
    await expect(github.archive(stranger, '504', 'main')).rejects.toMatchObject({ statusCode: 403 })
    await expect(github.link(stranger, secrets.user, '101')).rejects.toMatchObject({
      statusCode: 403,
    })
    expect(env.calls.some((r) => r.includes('/93/'))).toBe(false)
    await db.exec("UPDATE github_repository_grants SET expires_at=now()-interval '1 second'")
    expect((await server.inject({ url: path })).json().repositories).toEqual([])
    env.loginId = 999
    await expect(github.link(user, secrets.user, '101')).rejects.toMatchObject({ statusCode: 403 })
    expect(env.tickets).toHaveLength(0)
  })

  it('validates installation, current permissions, narrowed token and branch names', async () => {
    const read = () => server.inject({ url: resource + '/branches' })
    env.suspended = true
    expect((await read()).statusCode).toBe(403)
    env.suspended = false
    env.appId = '406'
    expect((await read()).statusCode).toBe(403)
    expect(env.tickets).toHaveLength(0)
    env.appId = '405'
    env.missingRepo = true
    expect((await read()).statusCode).toBe(403)
    env.missingRepo = false
    env.repoId = 999
    expect((await read()).statusCode).toBe(403)
    env.repoId = 504
    env.badGrant = true
    expect((await read()).statusCode).toBe(403)
    env.badGrant = false
    env.permission = 'none'
    expect((await read()).statusCode).toBe(403)
    env.permission = 'read'
    env.transientErrors = 1
    expect((await read()).json()).toEqual({ branches: ['main', 'feature/code'] })
    expect(env.tickets[0]).toEqual({ repository_ids: [504], permissions: { contents: 'read' } })
    expect(env.revocations).toBe(5)
    expect(env.wrongIdentity || env.badSignature || env.attemptedNetworkLeak).toBe(false)
  })

  it('requires per-repository confirmation, current write permission and deduplicates publication', async () => {
    expect((await publish({ ...pull, confirmRepository: 'fixture/other' })).statusCode).toBe(403)
    expect((await publish({ ...pull, head: '../unsafe' })).statusCode).toBe(400)
    expect((await publish({ ...pull, base: pull.head })).statusCode).toBe(400)
    env.permission = 'read'
    expect((await publish()).statusCode).toBe(403)
    expect(env.published).toBe(0)
    env.permission = 'write'
    const created = await publish()
    expect(created.statusCode, created.body).toBe(201)
    expect(created.json()).toEqual({ ...result, url: 'https://github.com/fixture/project/pull/8' })
    expect((await publish()).statusCode).toBe(409)
    expect(env.published).toBe(1)
    const status = await server.inject({ url: resource + '/pulls/8' })
    expect(status.json()).toEqual(created.json())
    expect(env.tickets.at(-1)?.permissions).toEqual({ contents: 'read', pull_requests: 'read' })
    expect(status.body).not.toContain(secrets.installation)
  })

  it('never retries uncertain publications', async () => {
    env.publishUnavailable = true
    expect((await publish()).statusCode).toBe(502)
    expect((await publish()).statusCode).toBe(409)
    expect(env.published).toBe(1)
    expect((await db.query('SELECT state FROM github_publications')).rows).toEqual([
      { state: 'uncertain' },
    ])
  })

  it('bounds archives and validates the signed redirect without leaking credentials', async () => {
    const get = () => github.archive(user, '504', 'main')
    expect(await get()).toEqual(archive)
    expect(env.redirectLeaked).toBe(false)
    env.tooLarge = true
    await expect(get()).rejects.toMatchObject({ statusCode: 413 })
    env.tooLarge = false
    env.streamTooLarge = true
    await expect(get()).rejects.toMatchObject({ statusCode: 413 })
    env.streamTooLarge = false
    for (const location of [
      'https://internal.invalid/',
      signedLocation.replace('project', 'other'),
      signedLocation.replace('https:', 'http:'),
      signedLocation.replace('codeload', 'user@codeload'),
    ]) {
      env.location = location
      await expect(get()).rejects.toMatchObject({ statusCode: 502 })
    }
    expect(env.attemptedNetworkLeak).toBe(false)
    expect(env.revocations).toBe(7)
  })

  it('verifies exact webhook bytes, deduplicates both payload and delivery and revokes grants', async () => {
    const body = JSON.stringify({ action: 'suspend', installation: { id: 92 } }, null, 2)
    const delivery = randomUUID()
    expect((await webhook(body, delivery, body + ' ')).statusCode).toBe(403)
    expect((await webhook(body, delivery)).json()).toEqual({ accepted: true })
    expect((await server.inject({ url: path })).json().repositories).toEqual([])
    expect((await webhook(body, randomUUID())).json()).toEqual({ accepted: false })
    expect((await webhook('{}', delivery)).json()).toEqual({ accepted: false })
  })

  it('backs off on GitHub rate limits before sending additional API requests', async () => {
    const limited = setup(createGitHub(options))
    try {
      env.rateLimited = true
      expect((await limited.inject({ url: resource + '/branches' })).statusCode).toBe(429)
      const count = env.calls.length
      expect((await limited.inject({ url: resource + '/branches' })).statusCode).toBe(429)
      expect(env.calls).toHaveLength(count)
    } finally {
      await limited.close()
    }
  })
})
