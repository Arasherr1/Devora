import { expect, test } from 'vitest'
import { acceptedTicket, previewViewer, openViewer } from './previewPolicy'
const id = 'd00358dd-a311-49d1-9708-f4a044e77e0e'
const expires = 1000
const key = 'A'.repeat(43)
const url = 'http://127.0.0.1:4319/' + key + '/'
test('accept only a fresh opaque ticket on the exact configured origin', () => {
  const grant = { id, expires, url }
  expect(acceptedTicket(grant, 4319, 999)).toBe(true)
  expect(acceptedTicket(grant, 4319, 1000)).toBe(false)
  expect(acceptedTicket({ ...grant, expires: 601000 }, 4319, 999)).toBe(false)
  expect(acceptedTicket({ ...grant, id: key }, 4319, 999)).toBe(false)
  expect(acceptedTicket(grant, 4200, 999)).toBe(false)
  expect(acceptedTicket(grant, undefined, 999)).toBe(false)
  for (const bad of [
    url + '?token=x',
    url + '#fragment',
    url + '../',
    url.replace(key, 'x'),
    url.replace('127.0.0.1', 'example.test'),
    url.replace('127.0.0.1', 'alice@127.0.0.1'),
    url.replace('4319', '4319@localhost:4319'),
  ])
    expect(acceptedTicket({ ...grant, url: bad }, 4319, 999)).toBe(false)
})

test('a supported development viewer receives only a versioned, expiring capability', () => {
  const messages: string[] = []
  const bridge = { postMessage: (value: string) => messages.push(value) }
  const agent = 'AppleWebKit DevoraLocalPreview/1'
  const origin = 'http://localhost:3000'
  expect(previewViewer(undefined, agent, origin, 4200)).toBe('browser')
  expect(previewViewer(bridge, agent, origin, 4200)).toBe('native')
  expect(previewViewer(bridge, agent + '9', origin, 4200)).toBe('unsupported')
  expect(previewViewer(bridge, agent, origin, 4319)).toBe('unsupported')
  expect(previewViewer(bridge, agent, 'https://studio.example', 4200)).toBe('unsupported')
  const local = { id, expires: Date.now() + 60000, url: url.replace('4319', '4200') }
  expect(() => openViewer(bridge, { ...local, url })).toThrow()
  openViewer(bridge, local)
  expect(messages.map((s) => JSON.parse(s))).toEqual([
    { type: 'preview', version: 1, expires: local.expires, url: local.url },
  ])
})
