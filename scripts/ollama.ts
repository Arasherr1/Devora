// Local development only. Start a dedicated, cloud-disabled daemon and put a
// single authenticated HTTPS route between it and Core. No pull or fallback.
import { execFileSync, spawn } from 'node:child_process'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, unlink } from 'node:fs/promises'
import { createServer } from 'node:https'
import { createServer as socket, type Server } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { limits } from '../services/intelligence/src/policy.ts'
import { boundedJson, qwen } from '../services/intelligence/src/providers.ts'

const host = '127.0.0.1'
const fields = new Set([
  'model',
  'temperature',
  'stream',
  'max_tokens',
  'messages',
  'response_format',
])
async function listen(server: Server) {
  server.listen(0, host)
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Expected loopback port')
  return address.port
}

async function checkModel(base: string, signal: AbortSignal) {
  const data = (await boundedJson(
    await fetch(base + '/api/tags', { signal, redirect: 'error' }),
  )) as {
    models: { name: string; digest: string }[]
  }
  if (!data.models.some((m) => m.name === qwen.id && m.digest === qwen.digest))
    throw new Error(
      'Expected the pinned local Qwen weights. Check the Ollama model directory and digest.',
    )
}

export async function gateway(dir: string, port: number, token: string) {
  const base = 'http://' + host + ':' + port
  const key = join(dir, 'key.pem')
  const cert = join(dir, 'cert.pem')
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '1',
      '-subj',
      '/CN=localhost',
      '-addext',
      'subjectAltName=IP:127.0.0.1',
      '-addext',
      'basicConstraints=critical,CA:FALSE',
      '-keyout',
      key,
      '-out',
      cert,
    ],
    { stdio: 'ignore' },
  )
  const tls = { key: await readFile(key), cert: await readFile(cert) }
  await unlink(key)
  const expected = Buffer.from('Bearer ' + token)
  const server = createServer(tls, async (req, res) => {
    const auth = Buffer.from(req.headers.authorization ?? '')
    if (
      req.method !== 'POST' ||
      req.url !== qwen.path ||
      auth.length !== expected.length ||
      !timingSafeEqual(auth, expected)
    ) {
      res.writeHead(403).end()
      return
    }
    const controller = new AbortController()
    res.once('close', () => controller.abort())
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(limits.inferenceTimeout),
    ])
    try {
      const chunks: Buffer[] = []
      let size = 0
      for await (const chunk of req) {
        size += chunk.length
        if (size > 65536) throw new Error('Oversized request')
        chunks.push(chunk)
      }
      const body = Buffer.concat(chunks).toString('utf8')
      const input = JSON.parse(body)
      if (
        input.model !== qwen.id ||
        input.stream !== false ||
        input.max_tokens !== qwen.generationTokens ||
        Object.keys(input).some((key) => !fields.has(key))
      ) {
        res.writeHead(400).end()
        return
      }
      await checkModel(base, signal)
      // Never forward the gateway bearer, browser headers, or arbitrary URLs.
      const result = await boundedJson(
        await fetch(base + qwen.path, {
          method: 'POST',
          body,
          headers: { 'content-type': 'application/json' },
          signal,
          redirect: 'error',
        }),
      )
      res
        .writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
        .end(JSON.stringify(result))
    } catch {
      res.writeHead(502).end()
    }
  })
  return { server, cert, port: await listen(server) }
}

async function main() {
  // Never route loopback model requests through an environment proxy.
  if (
    (process.env.NODE_USE_ENV_PROXY === '1' || process.execArgv.includes('--use-env-proxy')) &&
    !(process.env.no_proxy ?? process.env.NO_PROXY ?? '').split(',').some((x) => x.trim() === host)
  )
    throw new Error(
      'Local inference requires 127.0.0.1 in NO_PROXY when an environment proxy is in use.',
    )
  const mode = process.argv[2]
  const evaluation = mode === 'quality' || mode === 'load'
  if (!evaluation && mode !== 'chat' && mode !== 'agent') throw new Error('Unknown Ollama mode')
  const dir = await mkdtemp(join(tmpdir(), 'devora-ollama-'))
  const stop = new AbortController()
  const { signal } = stop
  const shutdown = () => stop.abort()
  process.once('SIGINT', shutdown)
  process.once('SIGTERM', shutdown)
  const env = { PATH: process.env.PATH, HOME: homedir() }
  let proxy: Awaited<ReturnType<typeof gateway>> | undefined
  try {
    const probe = socket()
    const port = await listen(probe)
    await new Promise<void>((resolve) => probe.close(() => resolve()))
    const daemon = spawn('ollama', ['serve'], {
      cwd: dir,
      stdio: 'ignore',
      env: {
        ...env,
        HOME: dir,
        OLLAMA_HOST: host + ':' + port,
        OLLAMA_NO_CLOUD: '1',
        OLLAMA_NOPRUNE: '1',
        OLLAMA_MODELS: resolve(process.env.OLLAMA_MODELS || join(homedir(), '.ollama/models')),
        OLLAMA_CONTEXT_LENGTH: String(qwen.contextTokens),
        OLLAMA_NUM_PARALLEL: '1',
        OLLAMA_MAX_QUEUE: '2',
      },
    })
    daemon.once('error', shutdown)
    daemon.once('exit', () => {
      if (!signal.aborted) process.exitCode = 1
      shutdown()
    })
    signal.addEventListener('abort', () => daemon.kill(), { once: true })
    const base = 'http://' + host + ':' + port
    for (let i = 0; i < 100; i++) {
      if (signal.aborted || i === 99)
        throw new Error('Cannot start local Ollama. Check the installed ollama command.')
      const ready = await fetch(base + '/api/version', {
        redirect: 'error',
        signal: AbortSignal.timeout(500),
      }).catch(() => null)
      if (ready?.ok) {
        await ready.body?.cancel()
        break
      }
      await delay(100)
    }
    await checkModel(base, AbortSignal.timeout(5000))
    const token = randomBytes(32).toString('hex')
    proxy = await gateway(dir, port, token)
    signal.throwIfAborted()
    const script = evaluation ? 'scripts/evaluation/' + mode + '.ts' : 'scripts/dev.ts'
    const core = spawn(process.execPath, ['--import', 'tsx', script], {
      stdio: 'inherit',
      env: {
        ...env,
        NODE_EXTRA_CA_CERTS: proxy.cert,
        DATA_DIR: process.env.DEVORA_OLLAMA_DATA_DIR ?? '.devora/ollama-db',
        ENABLE_MOCK_AI: 'false',
        ENABLE_PREVIEW: 'false',
        DEVORA_OLLAMA_MODE: evaluation ? 'agent' : mode,
        ...(evaluation && { EVAL_DAEMON_PID: String(daemon.pid), EVAL_DAEMON_PORT: String(port) }),
        DEVORA_OLLAMA_PORT: String(proxy.port),
        DEVORA_OLLAMA_TOKEN: token,
      },
    })
    signal.addEventListener('abort', () => core.kill(), { once: true })
    const [code] = await once(core, 'exit')
    if (!signal.aborted && code !== 0) process.exitCode = 1
  } finally {
    shutdown()
    proxy?.server.close()
    proxy?.server.closeAllConnections()
    await rm(dir, { recursive: true, force: true })
  }
}
if (import.meta.main) await main()
