import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { request } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { gateway } from '../scripts/ollama.ts'
import { qwen } from '../services/intelligence/src/providers.ts'

test('the loopback gateway authenticates, pins the model and never forwards credentials or redirects', async () => {
  let digest: string = qwen.digest
  const calls: string[] = []
  let redirect = false
  const backend = createServer((req, res) => {
    calls.push([req.method, req.url, req.headers.authorization].join(' '))
    if (req.url === '/api/tags') res.end(JSON.stringify({ models: [{ name: qwen.id, digest }] }))
    else if (redirect) res.writeHead(307, { location: '/different' }).end()
    else res.end('{}')
  })
  const dir = await mkdtemp(join(tmpdir(), 'devora-gateway-'))
  const host = '127.0.0.1'
  backend.listen(0, host)
  await once(backend, 'listening')
  const address = backend.address()
  if (!address || typeof address === 'string') throw Error('Missing local port')
  const proxy = await gateway(dir, address.port, 'test-only')
  try {
    const ca = await readFile(proxy.cert)
    function send(overrides: object = {}, auth = 'test-only', path: string = qwen.path) {
      return new Promise<number | undefined>((resolve, reject) => {
        const req = request(
          {
            host,
            port: proxy.port,
            path,
            method: 'POST',
            ca,
            agent: false,
            headers: { authorization: 'Bearer ' + auth },
          },
          (res) => {
            res.resume()
            resolve(res.statusCode)
          },
        )
        req.on('error', reject)
        req.end(
          JSON.stringify({
            model: qwen.id,
            stream: false,
            max_tokens: qwen.generationTokens,
            ...overrides,
          }),
        )
      })
    }
    expect(await send({}, 'wrong-key')).toBe(403)
    expect(await send({}, 'test-only', '/api/pull')).toBe(403)
    expect(await send({ model: 'unapproved' })).toBe(400)
    expect(await send({ tools: [] })).toBe(400)
    expect(calls).toEqual([])
    expect(await send()).toBe(200)
    expect(calls).toEqual(['GET /api/tags ', 'POST /v1/chat/completions '])
    redirect = true
    expect(await send()).toBe(502)
    expect(calls).toHaveLength(4)
    digest = 'unapproved'
    expect(await send()).toBe(502)
    expect(calls.slice(4)).toEqual(['GET /api/tags '])
  } finally {
    proxy.server.close()
    backend.close()
    await rm(dir, { recursive: true, force: true })
  }
})
