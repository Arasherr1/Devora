import { describe, expect, it } from 'vitest'
import { openViewer, previewViewer } from '../../web/src/previewPolicy'
import {
  allowed,
  parseFeedback,
  parsePreview,
  previewCapability,
  previewNavigation,
  studioOrigin,
} from './policy'
const origin = 'https://studio.example.test'
const request = JSON.stringify({ type: 'haptic', version: 1, kind: 'selection' })

describe('native Studio trust boundary', () => {
  it('permits a configured HTTPS origin and development-only localhost', () => {
    expect(studioOrigin(undefined, true)).toBe('http://localhost:3000')
    expect(studioOrigin(origin, false)).toBe(origin)
    expect(studioOrigin(origin + ':9443', false)).toBe(origin + ':9443')
    expect(studioOrigin(undefined, false)).toBe(null)
    expect(studioOrigin('http://localhost:3000', false)).toBe(null)
    expect(studioOrigin('https://localhost:3000', false)).toBe(null)
  })
  it('rejects non-canonical addresses, credentials and insecure network origins', () => {
    for (const address of [
      'http://studio.example.test',
      'http://localhost.evil.test',
      'http://127.0.0.1:3000',
      'https://user:pass@studio.example.test',
      'https://studio..example.test',
      'https://-invalid.test',
      origin + '/',
      origin + ':65536',
      origin + ':443',
      origin + '?token=value',
      origin + '#user',
      origin + '\n',
    ]) {
      expect(studioOrigin(address, true)).toBeNull()
    }
  })
  it('restricts all navigations to Studio root and its hash routes', () => {
    for (const path of ['/', '/#editor/code', '/#home'])
      expect(allowed(origin, origin + path)).toBe(true)
    for (const url of [
      origin + '.evil.test/',
      origin + '@evil.test/',
      origin + ':7788/',
      origin + '/api/v1/auth/github',
      origin + '/%2e/api',
      origin + '/../',
      origin + '/\\evil.test',
      origin + '/#home\n',
      origin + '/?secret',
      'intent:example',
      'javascript:alert(0)',
      'file:///etc/test',
      'https://preview.example.test/',
    ]) {
      expect(allowed(origin, url)).toBe(false)
    }
  })
  it('accepts only small, versioned and non-privileged feedback messages', () => {
    expect(parseFeedback(origin, origin + '/#editor', request)).toBe('selection')
    expect(parseFeedback(origin, 'https://preview.example.test/', request)).toBeNull()
    for (const input of [
      '{',
      'null',
      '[]',
      request + ' '.repeat(128),
      request.replace('1', '2'),
      request.replace('selection', 'read'),
      request.replace('haptic', 'native'),
      request.slice(0, -1) + ',"extra":"bad"}',
    ]) {
      expect(parseFeedback(origin, origin + '/', input)).toBeNull()
    }
  })
})

describe('isolated local preview bridge', () => {
  const studio = 'http://localhost:3000'
  const source = studio + '/#editor/code'
  const capability = previewCapability('ios', true, 'true', studio)
  const key = '-_1' + 'A'.repeat(40)
  const url = 'http://127.0.0.1:4200/' + key + '/'
  const now = 1700000000000
  const expires = now + 600000
  const ticket = { url, expires }
  const event = { type: 'preview', version: 1, ...ticket }
  const payload = JSON.stringify(event)
  it('only advertises the viewer for a deliberate local iOS development build', () => {
    expect(capability).toBe('DevoraLocalPreview/1')
    expect(previewCapability('ios', true, undefined, studio)).toBeUndefined()
    expect(previewCapability('ios', true, '1', studio)).toBeUndefined()
    expect(previewCapability('ios', false, 'true', studio)).toBeUndefined()
    expect(previewCapability('ios', true, 'true', origin)).toBeUndefined()
    expect(previewCapability('android', true, 'true', studio)).toBeUndefined()
    expect(parsePreview(undefined, source, payload, now)).toBeNull()
  })
  it('accepts the message produced by Studio without exposing a revocation ID or cookies', () => {
    const messages: string[] = []
    const bridge = { postMessage: (value: string) => messages.push(value) }
    expect(previewViewer(bridge, 'AppleWebKit ' + capability, studio, 4200)).toBe('native')
    const grant = { url, expires: Date.now() + 30000 }
    openViewer(bridge, { ...grant, id: 'd00358dd-a311-49d1-9708-f4a044e77e0e' })
    expect(messages).toHaveLength(1)
    expect(parsePreview(capability, source, messages[0], Date.now())).toEqual(grant)
    expect(parseFeedback(studio, source, messages[0])).toBeNull()
  })
  it('rejects unexpected documents and malformed, oversized or extended messages', () => {
    for (const document of [origin + '/', studio + '/api/v1/', studio + '.invalid/', url, ''])
      expect(parsePreview(capability, document, payload, now)).toBeNull()
    for (const data of [
      '{',
      'null',
      '[]',
      payload + ' '.repeat(256),
      request,
      JSON.stringify({ ...event, version: 2 }),
      JSON.stringify({ ...event, type: 'open' }),
      JSON.stringify({ ...event, extra: true }),
      JSON.stringify({ ...event, url: [url] }),
    ])
      expect(parsePreview(capability, source, data, now)).toBeNull()
  })
  it('rejects expired, extended, delayed or repeated grants', () => {
    expect(parsePreview(capability, source, payload, now)).toEqual(ticket)
    expect(parsePreview(capability, source, payload, expires)).toBeNull()
    expect(parsePreview(capability, source, payload, now, expires)).toBeNull()
    expect(parsePreview(capability, source, payload, now, expires + 1)).toBeNull()
    for (const value of [null, String(expires), now + 0.5, expires + 1]) {
      const data = JSON.stringify({ ...event, expires: value })
      expect(parsePreview(capability, source, data, now)).toBeNull()
    }
  })
  it('allows only the exact current ticket as the top-level document', () => {
    expect(previewNavigation(ticket, url, true, now)).toBe(true)
    expect(previewNavigation(ticket, url, false, now)).toBe(false)
    expect(previewNavigation(ticket, url, true, expires)).toBe(false)
    expect(previewNavigation(ticket, url.replace(key, 'b'.repeat(43)), true, now)).toBe(false)
    for (const address of [
      url.replace('127.0.0.1', 'localhost'),
      url.replace('127.0.0.1', 'a@127.0.0.1'),
      url.replace('4200', '4201'),
      url.replace(key, key.slice(1)),
      url.replace(key, key + 'b'),
      url.slice(0, -1),
      url + '?token=a',
      url + '#x',
      url + '/..',
      url + '\n',
      'data:text/plain,text',
      'file:///tmp/test',
      'about:blank',
    ]) {
      const data = JSON.stringify({ ...event, url: address })
      expect(parsePreview(capability, source, data, now)).toBeNull()
      expect(previewNavigation(ticket, address, true, now)).toBe(false)
    }
  })
})
