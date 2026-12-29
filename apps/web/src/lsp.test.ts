import { Text } from '@codemirror/state'
import { test, expect } from 'vitest'
import { diagnostics, suggestions } from './lsp'
test('LSP responses must match the exact document and UTF-16 revision', () => {
  const doc = Text.of(['const x = 1', '😎 test'])
  const uri = 'file:///workspace/source.ts'
  const start = { line: 1, character: 3 }
  const params = {
    uri,
    version: 7,
    diagnostics: [
      { message: 'message', severity: 1, range: { start, end: { line: 1, character: 7 } } },
      { message: 'out of range', range: { start, end: { line: 1, character: 9 } } },
      { message: 'reversed', range: { start, end: { line: 0, character: 0 } } },
      { message: 'fraction', range: { start, end: { line: 1.1, character: 2 } } },
      { message: { html: 'ignored' }, range: { start, end: start } },
    ],
  }
  expect(diagnostics(doc, params, uri, 8)).toBeUndefined()
  expect(diagnostics(doc, params, uri + 'x', 7)).toBeUndefined()
  expect(diagnostics(doc, params, uri, 7)).toEqual([
    { from: 15, to: 19, message: 'message', severity: 'error', source: 'TypeScript' },
  ])
})
test('completion data cannot execute commands or substitute edits', () => {
  expect(
    suggestions({
      items: [
        { label: 'trim', command: 'run', insertText: 'unexpected' },
        { label: '<html>' },
        { label: 'a\nb' },
        {},
      ],
    }),
  ).toEqual([{ label: 'trim', detail: 'TS' }])
  expect(suggestions({ items: Array(1000).fill({ label: 'test' }) })).toHaveLength(100)
  expect(suggestions(null)).toEqual([])
})
