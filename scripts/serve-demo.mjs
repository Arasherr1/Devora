import process from 'node:process'
import { URL } from 'node:url'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'

// Only serve the generated static files. No workspace API proxy or dev server.
const mime = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
}
const host = '127.0.0.1:7860'
createServer(async (req, res) => {
  const file = req.url === '/' ? 'index.html' : req.url?.slice(1)
  const type = file && mime[extname(file)]
  if (
    req.headers.host !== host ||
    !['GET', 'HEAD'].includes(req.method) ||
    !type ||
    !/^(?:index\.html|devora\.svg|assets\/[\w.-]+)$/.test(file)
  )
    return res.writeHead(404).end()
  try {
    const data = await readFile(new URL('./' + file, import.meta.url))
    res.writeHead(200, {
      'Content-Type': type,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy':
        "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    })
    res.end(data)
  } catch {
    res.writeHead(404).end()
  }
}).listen(7860, '127.0.0.1', () =>
  process.stdout.write('Devora local demo · http://' + host + '\n'),
)
