// Browser-only preview adapter. No server login, code execution, or cloud file storage.
import { templates } from '../../../packages/templates/sources'
import { RequestError } from './api'
import type { Session, Workspace } from './api'

type Source = { path: string; content: string; revision: string }
type Space = { workspace: Workspace; files: Source[]; folders: string[] }
type State = { user: Session['user']; spaces: Space[] }
const key =
  import.meta.env.MODE === 'local-demo' ? 'devora-local-demo-v1' : 'devora-cloudflare-preview-v1'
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
const fail = (message: string): never => {
  throw new Error(message)
}
const checked = (path: unknown): string => {
  if (
    typeof path !== 'string' ||
    !path ||
    path.length > 300 ||
    path.includes('\\') ||
    path.split('/').some((part) => !part || part === '.' || part === '..')
  ) {
    return fail('Invalid file path')
  }
  return path
}
const under = (parent: string, path: string) => path === parent || path.startsWith(parent + '/')
function sample(name: string, template: Workspace['template'], state: string): Space {
  const workspace: Workspace = {
    id: revision(),
    name,
    template,
    profile: 'small',
    state,
    repository: null,
    updatedAt: now(),
    createdAt: now(),
    error: null,
  }
  return fromTemplate(workspace)
}
function fromTemplate(workspace: Workspace): Space {
  const files = Object.entries(templates[workspace.template]).map(([path, content]) => ({
    path,
    content,
    revision: revision(),
  }))
  const folders = [
    ...new Set(
      files
        .filter((f) => f.path.includes('/'))
        .map((f) => f.path.slice(0, f.path.lastIndexOf('/'))),
    ),
  ]
  return { workspace, files, folders }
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
  const save = (value: unknown = null): T => {
    persist(state)
    return result(value)
  }
  const session = (): Session => ({
    demo: true,
    local: true,
    github: false,
    githubApp: false,
    preview: false,
    runtime: 'storage',
    user: state.user,
    csrf: 'browser-preview',
  })
  if (url.pathname === '/session' && method === 'GET') return result(session())
  if (url.pathname === '/auth/local' && method === 'POST') {
    if (!state.user) {
      state.user = { id: revision(), name: 'Demo developer', role: 'user', theme: 'dark' }
      state.spaces = [
        sample('Orbit Notes', 'static', 'running'),
        sample('Color Tools', 'typescript', 'running'),
        sample('Weather Log', 'python', 'suspended'),
      ]
      state.spaces[0].files.find((f) => f.path === 'index.html')!.content = templates.static[
        'index.html'
      ]
        .replace('My project', 'Orbit Notes')
        .replace('Hello, Devora.', 'Orbit Notes')
        .replace('Develop anywhere.', 'Three ideas for the next launch.')
      state.spaces[1].files[0].content =
        "type RGB = [number, number, number]\n\nfunction hex(color: RGB) {\n  return '#' + color.map(n => n.toString(16).padStart(2, '0')).join('')\n}\n\nconsole.log(hex([140, 104, 255]))\n"
      state.spaces[2].files[0].content =
        "temperatures = [18, 20, 21, 22, 19]\nmean = sum(temperatures) / len(temperatures)\nprint(f'Average: {mean:.1f} °C')\n"
    }
    return save(session())
  }
  if (!state.user) return fail('Open a preview session first.')
  if (url.pathname === '/session' && method === 'PATCH') {
    if (typeof body.name === 'string' && body.name.trim())
      state.user.name = body.name.trim().slice(0, 60)
    if (body.theme === 'dark' || body.theme === 'light') state.user.theme = body.theme
    return save(session())
  }
  if (url.pathname === '/sessions' && method === 'GET') {
    return result({
      sessions: [{ id: state.user.id, device: 'This browser', current: true, createdAt: now() }],
    })
  }
  if (
    (url.pathname === '/logout' && method === 'POST') ||
    (url.pathname === '/account' && method === 'DELETE' && body.confirm === 'DELETE')
  ) {
    localStorage.removeItem(key)
    return result(null)
  }
  if (url.pathname === '/workspaces') {
    if (method === 'GET') return result({ workspaces: state.spaces.map((s) => s.workspace) })
    if (method === 'POST') {
      if (state.spaces.length >= 12) return fail('Preview limit: 12 workspaces.')
      if (typeof body.name !== 'string' || !body.name.trim())
        return fail('Workspace name is required.')
      const template = String(body.template ?? 'blank') as Workspace['template']
      const profile = String(body.profile ?? 'standard') as Workspace['profile']
      const w: Workspace = {
        id: revision(),
        name: body.name.trim().slice(0, 60),
        template,
        profile,
        state: 'running',
        repository: null,
        updatedAt: now(),
        createdAt: now(),
        error: null,
      }
      if (!Object.hasOwn(templates, template)) return fail('Unknown template.')
      state.spaces.unshift(fromTemplate(w))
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
  if (
    method === 'POST' &&
    ['start', 'resume', 'restart', 'stop', 'suspend'].includes(action ?? '')
  ) {
    w.state = action === 'stop' ? 'stopped' : action === 'suspend' ? 'suspended' : 'running'
    w.updatedAt = now()
    return save(w)
  }
  if (w.state !== 'running') throw new RequestError('Workspace is not running.', 409)
  if (action === 'files' && method === 'GET') {
    const path = url.searchParams.get('path') ?? ''
    const file = files.find((f) => f.path === path)
    if (file) return result(file)
    if (path && !folders.includes(path)) throw new RequestError('Path not found.', 404)
    const prefix = path ? path + '/' : ''
    const entries = new Map<string, { name: string; path: string; kind: 'file' | 'directory' }>()
    for (const item of [
      ...folders.map((p) => ({ path: p, kind: 'directory' as const })),
      ...files.map((f) => ({ path: f.path, kind: 'file' as const })),
    ]) {
      if (!item.path.startsWith(prefix) || item.path === path) continue
      const rest = item.path.slice(prefix.length)
      const name = rest.split('/')[0]!
      entries.set(name, {
        name,
        path: prefix + name,
        kind: rest.includes('/') ? 'directory' : item.kind,
      })
    }
    return result({
      entries: [...entries.values()]
        .sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name))
        .slice(
          Number(url.searchParams.get('offset') ?? 0),
          Number(url.searchParams.get('offset') ?? 0) + 200,
        ),
    })
  }
  if (action === 'files' && method === 'PUT') {
    const path = checked(body.path)
    if (path.includes('/') && !folders.includes(path.slice(0, path.lastIndexOf('/'))))
      return fail('Parent directory missing.')
    if (typeof body.content !== 'string' || new TextEncoder().encode(body.content).length > 262144)
      return fail('Preview file limit: 256 KiB.')
    const file = files.find((f) => f.path === path)
    if (file ? file.revision !== body.revision : body.revision !== null)
      throw new RequestError('File revision changed.', 409)
    if (folders.includes(path)) return fail('Path exists.')
    if (!file && files.length >= 100) return fail('Preview limit: 100 files.')
    const next = { path, content: body.content, revision: revision() }
    if (file) Object.assign(file, next)
    else files.push(next)
    w.updatedAt = now()
    return save(next)
  }
  if (action === 'files' && method === 'POST') {
    const path = checked(body.path)
    if (path.includes('/') && !folders.includes(path.slice(0, path.lastIndexOf('/'))))
      return fail('Parent directory missing.')
    if (body.action === 'mkdir') {
      if (files.some((f) => f.path === path) || folders.includes(path)) return fail('Path exists.')
      folders.push(path)
      return save()
    }
    const source = files.filter((f) => under(path, f.path))
    const dirs = folders.filter((p) => under(path, p))
    if (!source.length && !dirs.length) throw new RequestError('Path not found.', 404)
    if (body.revision && source[0]?.revision !== body.revision)
      throw new RequestError('File revision changed.', 409)
    if (body.action === 'delete') {
      if (dirs.length && (dirs.length > 1 || source.length)) return fail('Folder is not empty.')
      space.files = files.filter((f) => !under(path, f.path))
      space.folders = folders.filter((p) => !under(path, p))
      return save()
    }
    if (body.action === 'rename' || body.action === 'copy') {
      const to = checked(body.to)
      if (to.includes('/') && !folders.includes(to.slice(0, to.lastIndexOf('/'))))
        return fail('Parent directory missing.')
      if (body.action === 'copy' && files.length + source.length > 100)
        return fail('Preview limit: 100 files.')
      if (
        under(path, to) ||
        files.some((f) => under(to, f.path)) ||
        folders.some((p) => under(to, p))
      )
        return fail('Destination already exists.')
      if (body.action === 'rename') {
        space.files = files.filter((f) => !under(path, f.path))
        space.folders = folders.filter((p) => !under(path, p))
      }
      space.files.push(
        ...source.map((f) => ({
          ...f,
          path: to + f.path.slice(path.length),
          revision: revision(),
        })),
      )
      space.folders.push(...dirs.map((p) => to + p.slice(path.length)))
      return save()
    }
  }
  if (action === 'search' && method === 'GET') {
    const q = (url.searchParams.get('q') ?? '').toLowerCase()
    const matches = files.flatMap((f) =>
      f.content
        .split('\n')
        .flatMap((line, i) =>
          line.toLowerCase().includes(q) ? [{ path: f.path, line: i + 1, text: line }] : [],
        ),
    )
    return result({ matches: matches.slice(0, 100), truncated: matches.length > 100 })
  }
  return fail(
    'This feature requires the full Devora server. It is disabled in the browser preview.',
  )
}
