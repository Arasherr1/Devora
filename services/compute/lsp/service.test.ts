import { test, expect } from 'vitest'
import { languageService } from './service.mts'

function session(language: string) {
  const handle = languageService(language)
  return (method: string, params: unknown = {}, id?: number) =>
    handle({ jsonrpc: '2.0', method, params, id })
}
test('limits language input and disallows document escapes', () => {
  const send = session('typescript')
  expect(send('textDocument/completion', {}, 1)).toMatchObject({ error: { code: -32002 } })
  expect(send('initialize', {}, 2)).toMatchObject({
    id: 2,
    result: { capabilities: { textDocumentSync: 1 } },
  })
  const doc = {
    uri: 'file:///workspace/main.ts',
    languageId: 'typescript',
    version: 1,
    text: 'let x:string = 1',
  }
  for (const change of [
    { uri: 'file:///workspace/%2E%2E/secret.ts' },
    { uri: 'file:///etc/main.ts' },
    { uri: 'file:///workspace/main.py' },
    { languageId: 'javascript' },
    { text: '🚀'.repeat(32769) },
  ]) {
    expect(send('textDocument/didOpen', { textDocument: { ...doc, ...change } })).toBeUndefined()
  }
  expect(
    send('textDocument/completion', { textDocument: doc, position: { line: 0, character: 0 } }, 3),
  ).toMatchObject({ error: { code: -32602 } })
})
test('reports type errors, rejects stale updates, and provides bounded member completion', () => {
  const send = session('typescript')
  const uri = 'file:///workspace/demo%20snippet.ts'
  const doc = { uri, languageId: 'typescript', version: 1, text: 'let x:string = 1' }
  send('initialize', {}, 1)
  send('initialized')
  expect(send('textDocument/didOpen', { textDocument: doc })).toMatchObject({
    method: 'textDocument/publishDiagnostics',
    params: { uri, version: 1, diagnostics: [{ code: 2322, severity: 1 }] },
  })
  const edit = {
    textDocument: { uri, version: 2 },
    contentChanges: [{ text: 'let x = "🚀"\nx.toUpperCase()' }],
  }
  expect(send('textDocument/didChange', edit)).toMatchObject({
    params: { version: 2, diagnostics: [] },
  })
  expect(
    send('textDocument/didChange', { ...edit, contentChanges: [{ text: 'x = 2' }] }),
  ).toBeUndefined()
  expect(
    send(
      'textDocument/completion',
      { textDocument: { uri }, position: { line: 1, character: 4 } },
      2,
    ),
  ).toMatchObject({
    id: 2,
    result: { items: expect.arrayContaining([expect.objectContaining({ label: 'toUpperCase' })]) },
  })
  expect(
    send(
      'textDocument/completion',
      { textDocument: { uri }, position: { line: 1, character: 300 } },
      3,
    ),
  ).toMatchObject({ error: { code: -32602 } })
  expect(send('textDocument/didClose', { textDocument: { uri } })).toMatchObject({
    params: { diagnostics: [] },
  })
  expect(send('shutdown', {}, 4)).toMatchObject({ result: null })
})
test('supports JavaScript syntax diagnostics without reading project modules', () => {
  const send = session('javascript')
  const doc = {
    uri: 'file:///workspace/index.js',
    languageId: 'javascript',
    version: 1,
    text: 'const = ;',
  }
  send('initialize', {}, 1)
  expect(send('textDocument/didOpen', { textDocument: doc })).toMatchObject({
    params: {
      diagnostics: expect.arrayContaining([expect.objectContaining({ source: 'TypeScript' })]),
    },
  })
})
