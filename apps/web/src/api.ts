import { t } from './i18n'
export type Theme = 'dark' | 'light'
export type Session = {
  demo?: boolean
  lsp?: boolean
  githubApp?: boolean
  preview: boolean
  previewPort?: number
  local: boolean
  github: boolean
  runtime: 'docker' | 'storage'
  user: null | { id: string; name: string; role: 'user' | 'admin'; theme: Theme }
  csrf?: string
}
export type Auth = Session & { user: NonNullable<Session['user']>; csrf: string }
export type Workspace = {
  id: string
  name: string
  template: keyof typeof t.templates
  state: string
  profile: keyof typeof t.profiles
  repository: string | null
  updatedAt: string
  createdAt: string
  error: string | null
}
export type FileEntry = { name: string; path: string; kind: 'directory' | 'file' }
export type Source = { path: string; content: string; revision: string }
export const base = '/api/v1'
export class RequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}
export function explain(error: unknown) {
  return error instanceof Error ? error.message : t.unknown
}
export async function api<T>(
  route: string,
  options: { body?: unknown; method?: string; csrf?: string; signal?: AbortSignal } = {},
): Promise<T> {
  if (import.meta.env.MODE === 'local-demo' || import.meta.env.MODE === 'private-preview') {
    const { previewRequest } = await import('./cloudPreview')
    return previewRequest<T>(route, options)
  }
  const { body, csrf, method, signal } = options
  const response = await fetch(base + route, {
    method: method ?? (body === undefined ? 'GET' : 'POST'),
    credentials: 'same-origin',
    cache: 'no-store',
    signal,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(csrf ? { 'X-CSRF-Token': csrf } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch((e) => {
    if (signal?.aborted) throw e
    throw new RequestError(t.failed, 0)
  })
  const result = response.status === 204 ? null : await response.json().catch(() => null)
  if (!response.ok) {
    if (response.status === 401) window.dispatchEvent(new Event('devora:expired'))
    throw new RequestError(
      typeof result?.error === 'string' ? result.error : t.unknown,
      response.status,
    )
  }
  return result as T
}
export const workspacePath = (id: string) => '/workspaces/' + encodeURIComponent(id)
export const filePath = (id: string, path: string) =>
  workspacePath(id) + '/files?path=' + encodeURIComponent(path)
export const list = async (id: string, path = '', offset = 0) =>
  (await api<{ entries: FileEntry[] }>(filePath(id, path) + '&offset=' + offset)).entries
export const getSource = (id: string, path: string) => api<Source>(filePath(id, path))
export const uid = () => crypto.randomUUID()
export const date = (value: string) =>
  new Intl.DateTimeFormat('en', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(value))
export function draftKey(session: Auth, id: string) {
  return 'devora:' + session.user.id + ':' + id
}
export function clearData(userId: string) {
  for (const key of Object.keys(sessionStorage))
    if (key.startsWith('devora:' + userId + ':')) sessionStorage.removeItem(key)
}
export function haptic(kind: 'selection' | 'success' | 'error') {
  const bridge = (window as Window & { ReactNativeWebView?: { postMessage: (s: string) => void } })
    .ReactNativeWebView
  bridge?.postMessage(JSON.stringify({ version: 1, type: 'haptic', kind }))
}
