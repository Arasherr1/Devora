// Core may issue a local preview on exactly one configured loopback port.
export type Ticket = { id: string; url: string; expires: number }
export function acceptedTicket(ticket: Ticket, port: number | undefined, now = Date.now()) {
  if (
    !ticket ||
    typeof ticket.id !== 'string' ||
    !port ||
    !Number.isInteger(port) ||
    port < 1024 ||
    port > 65535 ||
    !Number.isSafeInteger(ticket.expires) ||
    ticket.expires <= now ||
    ticket.expires - now > 600000 ||
    !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(ticket.id)
  )
    return false
  const prefix = 'http://127.0.0.1:' + port + '/'
  return (
    typeof ticket.url === 'string' &&
    ticket.url.startsWith(prefix) &&
    /^[\w-]{43}\/$/.test(ticket.url.slice(prefix.length))
  )
}

type Bridge = { postMessage: (value: string) => void }
export function previewViewer(
  bridge: Bridge | undefined,
  userAgent: string,
  origin: string,
  port: number | undefined,
) {
  if (!bridge) return 'browser'
  // The user agent is a UI capability hint. Native policy must revalidate the message.
  return origin === 'http://localhost:3000' &&
    port === 4200 &&
    /(?:^|\s)DevoraLocalPreview\/1(?:\s|$)/.test(userAgent)
    ? 'native'
    : 'unsupported'
}
export function openViewer(bridge: Bridge, ticket: Ticket) {
  if (!acceptedTicket(ticket, 4200)) throw new Error()
  bridge.postMessage(
    JSON.stringify({ version: 1, type: 'preview', url: ticket.url, expires: ticket.expires }),
  )
}
