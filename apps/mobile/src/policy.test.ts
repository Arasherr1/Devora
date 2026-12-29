import { describe, expect, it } from 'vitest'
import { allowed, parseFeedback, studioOrigin } from './policy'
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
