import { createPrivateKey, sign } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { z } from 'zod'

export class IntegrationError extends Error {
  constructor(
    public statusCode: number,
    message: string,
  ) {
    super(message)
  }
}

export const id = z.number().int().positive().max(Number.MAX_SAFE_INTEGER)
export const identifier = z
  .string()
  .regex(/^[1-9]\d{0,15}$/)
  .refine((s) => Number.isSafeInteger(Number(s)))
export const fullName = z
  .string()
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}\/[a-zA-Z0-9_.-]{1,100}$/)
  .refine((s) => !['.', '..'].includes(s.split('/')[1]))
export const branch = z
  .string()
  .regex(/^[a-zA-Z0-9_][a-zA-Z0-9._/-]{0,199}$/)
  .refine(
    (s) =>
      !s.includes('..') &&
      !s.endsWith('.') &&
      s.split('/').every((p) => p.length > 0 && !p.startsWith('.') && !p.endsWith('.lock')),
  )
export const sha = z.string().regex(/^[a-f0-9]{40}$/)
export const actor = z.object({ id, login: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}$/) })
export const expiration = z.string().datetime()

export interface Config {
  appId: string
  privateKey: string
  appSlug: string
  webhookSecret: string
  db: { query(sql: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }> }
  transport?: typeof fetch
}
type Method = 'GET' | 'POST' | 'DELETE'
const maxJson = 2 * 1024 * 1024
const maxArchive = 8 * 1024 * 1024

export function invalid(): never {
  throw new IntegrationError(502, 'GitHub returned an invalid response')
}
export function forbidden(): never {
  throw new IntegrationError(403, 'GitHub authorization required')
}

async function bytes(response: Response, max: number) {
  if (!response.body) return invalid()
  const stream = response.body.getReader()
  // Do not retain arbitrarily many small stream chunks.
  let storage = Buffer.alloc(16384)
  let size = 0
  try {
    if (Number(response.headers.get('content-length')) > max)
      throw new IntegrationError(413, 'GitHub response too large')
    while (true) {
      const { done, value } = await stream.read()
      if (done) break
      const next = size + value.length
      if (next > max) throw new IntegrationError(413, 'GitHub response too large')
      if (next > storage.length) {
        const expanded = Buffer.alloc(Math.min(max, Math.max(next, storage.length * 2)))
        storage.copy(expanded, 0, 0, size)
        storage = expanded
      }
      storage.set(value, size)
      size = next
    }
    return storage.subarray(0, size)
  } catch (error) {
    if (error instanceof IntegrationError) throw error
    return invalid()
  } finally {
    await stream.cancel().catch(() => undefined)
  }
}

export function client(config: Config) {
  identifier.parse(config.appId)
  z.string()
    .regex(/^[a-z0-9-]{1,100}$/)
    .parse(config.appSlug)
  if (Buffer.byteLength(config.webhookSecret) < 32)
    throw new Error('GitHub webhook secret is too short')
  const key = createPrivateKey(config.privateKey)
  if (key.asymmetricKeyType !== 'rsa' || (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048)
    throw new Error('GitHub App requires an RSA private key')
  const transport = config.transport ?? fetch
  let blockedUntil = 0
  function jwt() {
    const now = Math.floor(Date.now() / 1000)
    const encoded = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url')
    const data =
      encoded({ alg: 'RS256', typ: 'JWT' }) +
      '.' +
      encoded({ iss: config.appId, iat: now - 60, exp: now + 480 })
    return data + '.' + sign('RSA-SHA256', Buffer.from(data), key).toString('base64url')
  }
  async function fetchGitHub(
    path: string,
    token: string,
    signal: AbortSignal,
    method: Method = 'GET',
    data?: object,
  ) {
    if (Date.now() < blockedUntil) throw new IntegrationError(429, 'GitHub rate limit')
    for (let attempt = 0; attempt < 2; attempt++) {
      let response: Response
      try {
        response = await transport('https://api.github.com' + path, {
          method,
          signal,
          redirect: 'manual',
          headers: {
            authorization: 'Bearer ' + token,
            'user-agent': 'Devora-GitHub-App',
            'x-github-api-version': '2022-11-28',
            accept: 'application/vnd.github+json',
            ...(data ? { 'content-type': 'application/json' } : {}),
          },
          body: data ? JSON.stringify(data) : undefined,
        })
      } catch {
        throw new IntegrationError(503, 'GitHub unavailable')
      }
      if (response.ok || response.status === 302) return response
      await response.body?.cancel().catch(() => undefined)
      const retry = response.headers.get('retry-after')
      if (
        response.status === 429 ||
        (response.status === 403 &&
          (retry || response.headers.get('x-ratelimit-remaining') === '0'))
      ) {
        const reset = (Number(response.headers.get('x-ratelimit-reset')) || 0) * 1000
        const wait = Math.max(60000, (Number(retry) || 0) * 1000, reset - Date.now())
        blockedUntil = Date.now() + Math.min(wait, 3600000)
        throw new IntegrationError(429, 'GitHub rate limit')
      }
      if (!attempt && method === 'GET' && [502, 503, 504].includes(response.status) && !retry) {
        await sleep(120)
        continue
      }
      if ([401, 403, 404].includes(response.status)) return forbidden()
      if (response.status === 422) throw new IntegrationError(409, 'GitHub rejected the operation')
      throw new IntegrationError(502, 'GitHub request failed')
    }
    return invalid()
  }

  async function json<T>(
    schema: z.ZodType<T>,
    path: string,
    token: string,
    signal: AbortSignal,
    method: Method = 'GET',
    data?: object,
  ): Promise<T> {
    const response = await fetchGitHub(path, token, signal, method, data)
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined)
      return invalid()
    }
    const body = await bytes(response, maxJson)
    try {
      return schema.parse(JSON.parse(body.toString('utf8')))
    } catch {
      return invalid()
    }
  }

  async function download(
    repo: string,
    commit: string,
    token: string,
    signal: AbortSignal,
  ): Promise<Uint8Array> {
    const first = await fetchGitHub('/repos/' + repo + '/tarball/' + commit, token, signal)
    await first.body?.cancel().catch(() => undefined)
    const location = first.headers.get('location')
    if (first.status !== 302 || !location || location.length > 4096) return invalid()
    try {
      const target = new URL(location)
      const allowed = ['/' + repo + '/legacy.tar.gz/' + commit, '/' + repo + '/tar.gz/' + commit]
      if (
        target.origin !== 'https://codeload.github.com' ||
        target.username ||
        target.password ||
        target.hash ||
        !allowed.includes(target.pathname)
      )
        return invalid()
      // GitHub supplies a short-lived signed redirect. Never forward authorization to codeload.
      const response = await transport(target, {
        signal,
        redirect: 'error',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
      })
      if (response.status !== 200) {
        await response.body?.cancel().catch(() => undefined)
        return invalid()
      }
      const data = await bytes(response, maxArchive)
      if (data[0] !== 0x1f || data[1] !== 0x8b) return invalid()
      return data
    } catch (error) {
      if (error instanceof IntegrationError) throw error
      return invalid()
    }
  }

  async function revoke(token: string) {
    try {
      const response = await fetchGitHub(
        '/installation/token',
        token,
        AbortSignal.timeout(2000),
        'DELETE',
      )
      await response.body?.cancel().catch(() => undefined)
    } catch {
      // No credential is retained to retry. GitHub enforces its short expiry.
    }
  }
  return { jwt, json, download, revoke }
}
