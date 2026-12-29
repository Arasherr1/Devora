/* global TextEncoder, crypto, Response, URL, Headers */
// Private, device-only Studio preview. The password is an environment secret.
const encoder = new TextEncoder()
const loginPage =
  '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Devora private preview</title><style>body{margin:0;background:#101015;color:#f2f1fa;font:16px system-ui;display:grid;min-height:100dvh;place-items:center}main{max-width:330px;padding:24px}h1{font-size:32px}input,button{box-sizing:border-box;width:100%;font:inherit;padding:14px;border-radius:10px;margin:8px 0}input{background:#17171e;color:white;border:1px solid #4a4359}button{border:0;background:#7343d6;color:white}p{color:#b4b4c4}</style><main><h1>Devora</h1><p>Private mobile preview. Demo files stay on this device.</p><form method="post" action="/"><label for="code">Preview access code</label><input id="code" name="code" type="password" required autocomplete="current-password" maxlength="128"><button>Open preview</button></form></main></html>'
function response(body, status, headers = {}) {
  return new Response(body, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow',
      'X-Content-Type-Options': 'nosniff',
      ...headers,
    },
  })
}
async function digest(value) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value)))
  return Array.from(bytes, (v) => v.toString(16).padStart(2, '0')).join('')
}
function equal(a, b) {
  if (a.length !== b.length) return false
  let result = 0
  for (let i = 0; i < a.length; i++) result |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return result === 0
}
export default {
  async fetch(request, env) {
    if (!env.PREVIEW_CODE || env.PREVIEW_CODE.length < 24)
      return response('Preview unavailable', 503)
    const url = new URL(request.url)
    const token = await digest('devora-private-preview:v1:' + env.PREVIEW_CODE)
    const cookie =
      /(?:^|;\s*)devora_preview=([a-f0-9]{64})(?:;|$)/.exec(
        request.headers.get('Cookie') || '',
      )?.[1] || ''
    if (request.method === 'POST' && url.pathname === '/') {
      if (
        request.headers.get('Origin') !== url.origin ||
        Number(request.headers.get('Content-Length') || 0) > 4096
      )
        return response('Invalid request', 403)
      const form = await request.formData().catch(() => null)
      const code = form?.get('code')
      if (
        typeof code === 'string' &&
        code.length <= 128 &&
        equal(await digest('devora-private-preview:v1:' + code), token)
      ) {
        return response(null, 303, {
          Location: '/',
          'Set-Cookie':
            'devora_preview=' + token + '; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=3600',
        })
      }
      return response(loginPage, 401, { 'Content-Type': 'text/html; charset=utf-8' })
    }
    if (!equal(cookie, token)) {
      if (url.pathname !== '/') return response('Preview access required', 401)
      return response(loginPage, 200, { 'Content-Type': 'text/html; charset=utf-8' })
    }
    if (url.pathname.startsWith('/api/'))
      return response('Full server is disabled in this preview', 501)
    if (!['GET', 'HEAD'].includes(request.method)) return response('Method not allowed', 405)
    const asset = await env.ASSETS.fetch(request)
    const headers = new Headers(asset.headers)
    headers.set('Cache-Control', 'private, no-store')
    headers.set('X-Robots-Tag', 'noindex, nofollow')
    headers.set('X-Content-Type-Options', 'nosniff')
    return new Response(asset.body, { status: asset.status, headers })
  },
}
