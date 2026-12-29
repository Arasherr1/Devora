// Browser-only preview adapter. No server login, code execution, or cloud file storage.
import type { Session, Workspace } from './api'

type Source = { path: string; content: string; revision: string }
type Space = { workspace: Workspace; files: Source[]; folders: string[] }
type State = { user: Session['user']; spaces: Space[] }
const key = 'devora-cloudflare-preview-v1'
const initial = (): State => ({ user: null, spaces: [] })
function read(): State {
  const value = localStorage.getItem(key)
  return value ? (JSON.parse(value) as State) : initial()
}
function persist(state: State) {
  localStorage.setItem(key, JSON.stringify(state))
}
const now = () => new Date().toISOString()
const revision = () => crypto.randomUUID()
const fail = (message: string): never => { throw new Error(message) }
const checked = (path: unknown): string => {
  if (typeof path !== 'string' || !path || path.length > 300 || path.includes('\\') ||
      path.split('/').some((part) => !part || part === '.' || part === '..')) {
    return fail('Invalid file path')
  }
  return path
}
const under = (parent: string, path: string) => path === parent || path.startsWith(parent + '/')
const fixture: Record<string, Record<string, string>> = {
  static: {
    'index.html': '<!doctype html>\n<html lang="en">\n  <meta charset="utf-8">\n  <title>My project</title>\n  <link rel="stylesheet" href="style.css">\n  <h1>Hello, Devora.</h1>\n  <p>Develop anywhere.</p>\n  <button>Click me</button>\n  <script src="app.js"></script>\n</html>\n',
    'style.css': 'body { background: #17171d; color: #ececf3; font: 18px system-ui; padding: 8vw; }\n',
    'app.js': 'const button = document.querySelector("button")\nbutton.onclick = () => { button.textContent = "It works!" }\n',
  },
  typescript: { 'index.ts': 'const greet = (name: string) => "Hello, " + name\nconsole.log(greet("Devora"))\n' },
  python: { 'main.py': 'print("Hello, Devora!")\n' },
}
export async function previewRequest<T>(
  route: string,
  options: { body?: unknown; method?: string; signal?: AbortSignal } = {},
): Promise<T> {
  if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  const method = options.method ?? (options.body === undefined ? 'GET' : 'POST')
  const body = (options.body ?? {}) as Record<string, unknown>
  const url = new URL(route, 'https://preview.invalid')
  const state = read()
  const result = (value: unknown): T => value as T
  const save = (value: unknown = null): T => { persist(state); return result(value) }
  const session = (): Session => ({
    local: true, github: false, githubApp: false, preview: false, runtime: 'storage',
    user: state.user, csrf: 'browser-preview',
  })
  if (url.pathname === '/session' && method === 'GET') return result(session())
  if (url.pathname === '/auth/local' && method === 'POST') {
    state.user ??= { id: revision(), name: 'Preview user', role: 'user', theme: 'dark' }
    return save(session())
  }
  if (!state.user) return fail('Open a preview session first.')
  if (url.pathname === '/session' && method === 'PATCH') {
    if (typeof body.name === 'string' && body.name.trim()) state.user.name = body.name.trim().slice(0, 60)
    if (body.theme === 'dark' || body.theme === 'light') state.user.theme = body.theme
    return save(session())
  }
  if (url.pathname === '/sessions' && method === 'GET') {
    return result({ sessions: [{ id: state.user.id, device: 'This browser', current: true, createdAt: now() }] })
  }
  if (url.pathname === '/logout' || url.pathname === '/account') {
    localStorage.removeItem(key)
    return result(null)
  }
  if (url.pathname === '/workspaces') {
    if (method === 'GET') return result({ workspaces: state.spaces.map((s) => s.workspace) })
    if (method === 'POST') {
      if (state.spaces.length >= 12) return fail('Preview limit: 12 workspaces.')
      if (typeof body.name !== 'string' || !body.name.trim()) return fail('Workspace name is required.')
      const template = String(body.template ?? 'blank') as Workspace['template']
      const profile = String(body.profile ?? 'standard') as Workspace['profile']
      const w: Workspace = { id: revision(), name: body.name.trim().slice(0, 60), template,
        profile, state: 'running', repository: null, updatedAt: now(), createdAt: now(), error: null }
      state.spaces.unshift({ workspace: w, folders: [], files: Object.entries(fixture[template] ?? {}).map(([path, content]) => ({ path, content, revision: revision() })) })
      return save(w)
    }
  }
  const match = /^\/workspaces\/([^/]+)(?:\/([^/]+))?$/.exec(url.pathname)
  if (!match) return fail('Not available in this browser-only preview.')
  const space = state.spaces.find((s) => s.workspace.id === match[1])
  if (!space) return fail('Workspace not found.')
  const { workspace: w, files, folders } = space
  const action = match[2]
  if (!action && method === 'GET') return result(w)
  if (!action && method === 'DELETE') {
    if (body.name !== w.name) return fail('Name does not match.')
    state.spaces = state.spaces.filter((s) => s !== space)
    return save()
  }
  if (method === 'POST' && ['start', 'resume', 'restart', 'stop', 'suspend'].includes(action ?? '')) {
    w.state = action === 'stop' ? 'stopped' : action === 'suspend' ? 'suspended' : 'running'
    w.updatedAt = now()
    return save(w)
  }
  if (action === 'files' && method === 'GET') {
    const path = url.searchParams.get('path') ?? ''
    const file = files.find((f) => f.path === path)
    if (file) return result(file)
    const prefix = path ? path + '/' : ''
    const entries = new Map<string, { name: string; path: string; kind: 'file' | 'directory' }>()
    for (const item of [...folders.map((p) => ({ path: p, kind: 'directory' as const })), ...files.map((f) => ({ path: f.path, kind: 'file' as const }))]) {
      if (!item.path.startsWith(prefix) || item.path === path) continue
      const rest = item.path.slice(prefix.length)
      const name = rest.split('/')[0]!
      entries.set(name, { name, path: prefix + name, kind: rest.includes('/') ? 'directory' : item.kind })
    }
    return result({ entries: [...entries.values()].sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name)).slice(Number(url.searchParams.get('offset') ?? 0), Number(url.searchParams.get('offset') ?? 0) + 100) })
  }
  if (action === 'files' && method === 'PUT') {
    const path = checked(body.path)
    if (typeof body.content !== 'string' || body.content.length > 262144) return fail('Preview file limit: 256 KiB.')
    const file = files.find((f) => f.path === path)
    if (file ? file.revision !== body.revision : body.revision !== null) return fail('File revision changed.')
    if (!file && files.length >= 100) return fail('Preview limit: 100 files.')
    const next = { path, content: body.content, revision: revision() }
    if (file) Object.assign(file, next)
    else files.push(next)
    w.updatedAt = now()
    return save(next)
  }
  if (action === 'files' && method === 'POST') {
    const path = checked(body.path)
    if (body.action === 'mkdir') {
      if (!folders.includes(path)) folders.push(path)
      return save()
    }
    const source = files.filter((f) => under(path, f.path))
    const dirs = folders.filter((p) => under(path, p))
    if (body.action === 'delete') {
      space.files = files.filter((f) => !under(path, f.path))
      space.folders = folders.filter((p) => !under(path, p))
      return save()
    }
    if (body.action === 'rename' || body.action === 'copy') {
      const to = checked(body.to)
      if (under(path, to) || files.some((f) => under(to, f.path)) || folders.some((p) => under(to, p))) return fail('Destination already exists.')
      if (body.action === 'rename') {
        space.files = files.filter((f) => !under(path, f.path))
        space.folders = folders.filter((p) => !under(path, p))
      }
      space.files.push(...source.map((f) => ({ ...f, path: to + f.path.slice(path.length), revision: revision() })))
      space.folders.push(...dirs.map((p) => to + p.slice(path.length)))
      return save()
    }
  }
  if (action === 'search' && method === 'GET') {
    const q = (url.searchParams.get('q') ?? '').toLowerCase()
    const matches = files.flatMap((f) => f.content.split('\n').flatMap((line, i) => line.toLowerCase().includes(q) ? [{ path: f.path, line: i + 1, text: line }] : []))
    return result({ matches: matches.slice(0, 100), truncated: matches.length > 100 })
  }
  return fail('This feature requires the full Devora server. It is disabled in the browser preview.')
}
