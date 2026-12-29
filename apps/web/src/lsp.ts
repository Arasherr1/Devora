import { EditorState, type Text } from '@codemirror/state'
import { type EditorView, ViewPlugin } from '@codemirror/view'
import { setDiagnostics, type Diagnostic } from '@codemirror/lint'
import type { CompletionContext, CompletionResult } from '@codemirror/autocomplete'
import { base, workspacePath } from './api'
import { t } from './i18n'

type Message = Record<string, unknown>
function record(value: unknown): value is Message {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
function offset(doc: Text, pos: unknown) {
  if (!record(pos)) return
  const { line, character } = pos
  if (
    typeof line !== 'number' ||
    typeof character !== 'number' ||
    !Number.isInteger(line) ||
    !Number.isInteger(character) ||
    line < 0 ||
    line >= doc.lines ||
    character < 0
  )
    return
  const row = doc.line(line + 1)
  if (character <= row.length) return row.from + character
}

// Treat workspace responses like any other untrusted input. No rich content,
// executable commands, document edits or additional file requests are accepted.
export function diagnostics(doc: Text, params: unknown, uri: string, version: number) {
  if (
    !record(params) ||
    params.uri !== uri ||
    params.version !== version ||
    !Array.isArray(params.diagnostics)
  )
    return
  const result: Diagnostic[] = []
  for (const d of params.diagnostics.slice(0, 100)) {
    if (!record(d) || !record(d.range) || typeof d.message !== 'string') continue
    const from = offset(doc, d.range.start),
      to = offset(doc, d.range.end)
    if (from === undefined || to === undefined || from > to) continue
    result.push({
      from,
      to,
      severity: d.severity === 1 ? 'error' : 'warning',
      message: d.message.slice(0, 512),
      source: 'TypeScript',
    })
  }
  return result
}

export function suggestions(result: unknown) {
  if (!record(result) || !Array.isArray(result.items)) return []
  return result.items.slice(0, 100).flatMap((item) => {
    if (
      !record(item) ||
      typeof item.label !== 'string' ||
      !/^[$_\p{ID_Start}][$\u200c\u200d\p{ID_Continue}]{0,127}$/u.test(item.label)
    )
      return []
    return [{ label: item.label, detail: 'TS' }]
  })
}

export function languageClient(workspace: string, path: string, report: (msg: string) => void) {
  const ext = path.match(/\.([cm]?[jt]s|[jt]sx)$/i)?.[1]?.toLowerCase()
  if (!ext) return []
  const languageId = ext.includes('t') ? 'typescript' : 'javascript'
  const uri = 'file:///workspace/' + path.split('/').map(encodeURIComponent).join('/')
  const plugin = ViewPlugin.define((view: EditorView) => {
    const url = new URL(base + workspacePath(workspace) + '/lsp', location.href)
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    url.searchParams.set('language', languageId)
    const socket = new WebSocket(url)
    let ready = false,
      closed = false,
      version = 0,
      sequence = 1
    let sent: Text | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    let pending:
      | { id: number; finish: (value: CompletionResult | null) => void; from: number; doc: Text }
      | undefined
    const deadline = setTimeout(() => stop(t.lspLost), 20000)
    function stop(message?: string) {
      if (closed) return
      closed = true
      clearTimeout(timer)
      clearTimeout(deadline)
      pending?.finish(null)
      socket.close()
      if (message) report(message)
    }
    function send(method: string, params: unknown, id?: number) {
      if (closed || socket.readyState !== WebSocket.OPEN || socket.bufferedAmount > 524288) {
        stop(t.lspLost)
        return false
      }
      socket.send(JSON.stringify({ jsonrpc: '2.0', method, params, id }))
      return true
    }
    function sync() {
      clearTimeout(timer)
      if (!ready || closed) return false
      const doc = view.state.doc
      if (sent === doc) return true
      const text = doc.toString()
      if (doc.length > 131072 || new TextEncoder().encode(text).length > 131072) {
        stop(t.lspLarge)
        return false
      }
      sent = doc
      version++
      return version === 1
        ? send('textDocument/didOpen', { textDocument: { uri, version, languageId, text } })
        : send('textDocument/didChange', {
            textDocument: { uri, version },
            contentChanges: [{ text }],
          })
    }
    socket.onopen = () =>
      send('initialize', { processId: null, rootUri: null, capabilities: {} }, 1)
    socket.onclose = () => stop(t.lspLost)
    socket.onmessage = (event) => {
      if (closed) return
      if (typeof event.data !== 'string' || event.data.length > 262144) return stop(t.lspLost)
      let m: unknown
      try {
        m = JSON.parse(event.data)
      } catch {
        return stop(t.lspLost)
      }
      if (!record(m) || m.jsonrpc !== '2.0') return
      if (!ready && m.id === 1 && record(m.result)) {
        ready = true
        clearTimeout(deadline)
        send('initialized', {})
        sync()
      } else if (m.method === 'textDocument/publishDiagnostics' && sent === view.state.doc) {
        const items = diagnostics(sent, m.params, uri, version)
        if (items) view.dispatch(setDiagnostics(view.state, items))
      } else if (pending && m.id === pending.id) {
        const options = suggestions(m.result)
        pending.finish(
          options.length && pending.doc === view.state.doc ? { from: pending.from, options } : null,
        )
      }
    }
    return {
      update(change: { docChanged: boolean }) {
        if (change.docChanged && !closed) {
          pending?.finish(null)
          clearTimeout(timer)
          timer = setTimeout(sync, 350)
        }
      },
      complete(ctx: CompletionContext) {
        const before = ctx.matchBefore(/[\w$]*/)
        const from = before?.from ?? ctx.pos
        if (
          !ctx.explicit &&
          from === ctx.pos &&
          ctx.state.sliceDoc(Math.max(0, ctx.pos - 1), ctx.pos) !== '.'
        )
          return null
        if (ctx.state.doc !== view.state.doc || !sync()) return null
        const row = ctx.state.doc.lineAt(ctx.pos)
        pending?.finish(null)
        const id = ++sequence
        return new Promise<CompletionResult | null>((resolve) => {
          const timeout = setTimeout(() => finish(null), 3500)
          function finish(value: CompletionResult | null) {
            clearTimeout(timeout)
            if (pending?.id === id) pending = undefined
            resolve(value)
          }
          pending = { id, from, doc: ctx.state.doc, finish }
          ctx.addEventListener('abort', () => finish(null), { onDocChange: true })
          send(
            'textDocument/completion',
            {
              textDocument: { uri },
              position: { line: row.number - 1, character: ctx.pos - row.from },
            },
            id,
          )
        })
      },
      destroy: () => stop(),
    }
  })
  const autocomplete = (ctx: CompletionContext) => ctx.view?.plugin(plugin)?.complete(ctx) ?? null
  return [plugin, EditorState.languageData.of(() => [{ autocomplete }])]
}
