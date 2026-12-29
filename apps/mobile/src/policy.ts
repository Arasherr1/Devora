// The trusted configuration is a single canonical origin, never a launch URL.
// Strict DNS syntax also works on native platforms with partial URL polyfills.
export function studioOrigin(configured: string | undefined, development: boolean): string | null {
  const raw = configured ?? (development ? 'http://localhost:3000' : '')
  if (raw.length > 260 || raw.trim() !== raw) return null
  const parsed = /^(https?):\/\/([a-z0-9.-]+)(?::([1-9][0-9]{0,4}))?$/.exec(raw)
  if (!parsed) return null
  const [, scheme, host, port] = parsed
  if (port && (Number(port) > 65535 || port === (scheme === 'https' ? '443' : '80'))) return null
  if (
    host.length > 253 ||
    host.split('.').some((label) => !/^([a-z0-9]|[a-z0-9][a-z0-9-]{0,61}[a-z0-9])$/.test(label))
  )
    return null
  if (host === 'localhost') return development ? raw : null
  return scheme === 'https' && host.includes('.') && /\.[a-z]+$/.test(host) ? raw : null
}

// Studio navigates with hash routes. Reject document-level API requests, alternate
// paths, custom schemes and OAuth redirects until native handoff is available.
export function allowed(origin: string, url: string) {
  if (!origin || url.length > 4096 || url.includes('\\') || /[\r\n\t]/.test(url)) return false
  return url === origin + '/' || url.startsWith(origin + '/#')
}

export type Feedback = 'selection' | 'success' | 'error'

// This deliberately non-privileged bridge cannot read native data or execute JS.
// Some Android WebViews report the main-frame URL for subframe messages.
export function parseFeedback(origin: string, url: string, payload: string): Feedback | null {
  if (typeof payload !== 'string' || payload.length > 128 || !allowed(origin, url)) return null
  try {
    const value: unknown = JSON.parse(payload)
    if (
      !value ||
      typeof value !== 'object' ||
      Object.keys(value).length !== 3 ||
      !('version' in value) ||
      value.version !== 1 ||
      !('type' in value) ||
      value.type !== 'haptic' ||
      !('kind' in value)
    )
      return null
    const { kind } = value
    return kind === 'selection' || kind === 'success' || kind === 'error' ? kind : null
  } catch {
    return null
  }
}
