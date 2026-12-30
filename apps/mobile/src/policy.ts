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
  if (
    !origin ||
    typeof url !== 'string' ||
    url.length > 4096 ||
    url.includes('\\') ||
    /[\r\n\t]/.test(url)
  )
    return false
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

const localStudio = 'http://localhost:3000'
const ticketUrl = /^http:\/\/127\.0\.0\.1:4200\/[a-zA-Z0-9_-]{43}\/$/

// Android's incognito implementation clears process-wide cookies. Only iOS
// allocates a fresh, non-persistent website data store for this viewer.
export function previewCapability(
  platform: string,
  development: boolean,
  enabled: string | undefined,
  origin: string,
) {
  return platform === 'ios' && development && enabled === 'true' && origin === localStudio
    ? 'DevoraLocalPreview/1'
    : undefined
}

export type PreviewTicket = { url: string; expires: number }

function validExpiry(expires: number, now: number) {
  return Number.isSafeInteger(expires) && expires > now && expires - now <= 600000
}

export function parsePreview(
  capability: ReturnType<typeof previewCapability>,
  source: string,
  payload: string,
  now: number,
  previousExpiry = 0,
): PreviewTicket | null {
  if (
    capability !== 'DevoraLocalPreview/1' ||
    !allowed(localStudio, source) ||
    typeof payload !== 'string' ||
    payload.length > 256
  )
    return null
  try {
    const value: unknown = JSON.parse(payload)
    if (
      !value ||
      typeof value !== 'object' ||
      Object.keys(value).length !== 4 ||
      !('version' in value) ||
      value.version !== 1 ||
      !('type' in value) ||
      value.type !== 'preview' ||
      !('url' in value) ||
      typeof value.url !== 'string' ||
      !ticketUrl.test(value.url) ||
      !('expires' in value) ||
      typeof value.expires !== 'number' ||
      !validExpiry(value.expires, now) ||
      // Grants have a fixed ten-minute lifetime. Ignore delayed or repeated
      // bridge events after returning from a newer viewer.
      value.expires <= previousExpiry
    )
      return null
    return { url: value.url, expires: value.expires }
  } catch {
    return null
  }
}

export function previewNavigation(
  ticket: PreviewTicket,
  url: string,
  topFrame: boolean,
  now: number,
) {
  return (
    topFrame === true &&
    validExpiry(ticket.expires, now) &&
    ticketUrl.test(ticket.url) &&
    url === ticket.url
  )
}
