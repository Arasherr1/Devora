import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { basicSetup } from 'codemirror'
import { Compartment, EditorState, type Extension } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import {
  indentWithTab,
  undo,
  redo,
  indentMore,
  cursorCharLeft,
  cursorCharRight,
  cursorLineUp,
  cursorLineDown,
  selectAll,
} from '@codemirror/commands'
import { HighlightStyle, indentUnit, syntaxHighlighting } from '@codemirror/language'
import { openSearchPanel, closeSearchPanel } from '@codemirror/search'
import { linter } from '@codemirror/lint'
import { tags } from '@lezer/highlight'
import {
  BookOpen,
  FilePenLine,
  Copy,
  ClipboardPaste,
  Redo2,
  Undo2,
  Search,
  Settings2,
  Braces,
} from 'lucide-react'
import { t } from './i18n'
import { languageClient } from './lsp'
import { setDiagnostics } from '@codemirror/lint'
import { editorCopy as labels } from './editorCopy'
import { Dialog, IconButton, Loading } from './ui'
import { Keyboard, type CodingKey } from './Keyboard'

const ReadingView = lazy(() => import('./Markdown'))

type Config = { size: number; indent: number; wrap: boolean; keys: boolean; symbols: string }
const syntax = syntaxHighlighting(
  HighlightStyle.define([
    {
      tag: [tags.keyword, tags.operatorKeyword, tags.modifier, tags.controlKeyword],
      color: 'var(--accent)',
    },
    { tag: [tags.string, tags.regexp, tags.attributeValue], color: 'var(--success)' },
    { tag: [tags.bool, tags.number, tags.className, tags.typeName], color: 'var(--warning)' },
    {
      tag: [tags.tagName, tags.heading, tags.labelName, tags.attributeName],
      color: 'var(--syntax-red)',
    },
    { tag: [tags.function(tags.variableName), tags.propertyName], color: 'var(--syntax-blue)' },
    { tag: tags.comment, color: 'var(--muted)', fontStyle: 'italic' },
  ]),
)
const colors = EditorView.theme({
  '&': {
    height: '100%',
    background: 'var(--bg)',
    color: 'var(--text)',
    fontSize: 'var(--code-size)',
  },
  '&.cm-focused': { outline: 'var(--focus)', outlineOffset: '-2px' },
  '.cm-content:focus-visible': { outline: 'none' },
  '.cm-content': { padding: '10px 0', caretColor: 'var(--accent)' },
  '.cm-line': { paddingInline: '8px' },
  '.cm-scroller': { fontFamily: 'var(--mono)', lineHeight: '1.7', overflow: 'auto' },
  '.cm-cursor': { borderLeftColor: 'var(--accent)' },
  '.cm-gutters': {
    background: 'var(--bg)',
    color: 'var(--muted)',
    border: 'none',
    paddingInlineStart: '5px',
  },
  '.cm-activeLine,.cm-activeLineGutter': { background: 'var(--surface)' },
  '.cm-selectionBackground,&.cm-focused .cm-selectionBackground': { background: 'var(--tint)' },
  '.cm-tooltip,.cm-panels': {
    background: 'var(--raised)',
    color: 'var(--text)',
    border: '1px solid var(--line)',
  },
  '.cm-panel.cm-search': { font: '13px var(--sans)', padding: '8px' },
  '.cm-panel.cm-search label': {
    display: 'inline-flex',
    flexDirection: 'row',
    alignItems: 'center',
  },
  '.cm-panel.cm-search input[type=text]': {
    maxWidth: '14em',
    width: 'auto',
    padding: '4px',
    font: '13px var(--mono)',
  },
  '.cm-button': {
    display: 'inline-flex',
    color: 'var(--text)',
    background: 'var(--panel)',
    border: '1px solid var(--line)',
    padding: '5px',
  },
})
async function language(path: string): Promise<Extension> {
  const ext = path.split('.').at(-1)?.toLowerCase()
  switch (ext) {
    case 'js':
    case 'cjs':
    case 'mjs':
    case 'jsx':
    case 'ts':
    case 'tsx':
      return (await import('@codemirror/lang-javascript')).javascript({
        typescript: ext.startsWith('t'),
        jsx: ext.endsWith('x'),
      })
    case 'py':
      return (await import('@codemirror/lang-python')).python()
    case 'htm':
    case 'html':
      return (await import('@codemirror/lang-html')).html()
    case 'json': {
      const { json, jsonParseLinter } = await import('@codemirror/lang-json')
      return [json(), linter(jsonParseLinter())]
    }
    case 'md':
      return (await import('@codemirror/lang-markdown')).markdown()
    case 'css':
      return (await import('@codemirror/lang-css')).css()
    default:
      return []
  }
}
const configKey = 'devora:editor-settings'
export const defaultSymbols = '(){}[]<>/=;:_"\'`!@#$%&*+-|?'
function getConfig(): Config {
  const initial = {
    size: 14,
    indent: 2,
    wrap: matchMedia('(max-width: 760px)').matches,
    keys: matchMedia('(pointer: coarse)').matches,
    symbols: defaultSymbols,
  }
  try {
    return { ...initial, ...JSON.parse(localStorage.getItem(configKey) ?? '{}') }
  } catch {
    return initial
  }
}
const preferences = (opts: Config) => [
  indentUnit.of(' '.repeat(opts.indent)),
  EditorState.tabSize.of(opts.indent),
  ...(opts.wrap ? [EditorView.lineWrapping] : []),
]
export type DocumentState = { path: string; value: string; generation: number }
export default function Code({
  file,
  edit,
  save,
  report,
  hidden = false,
  lspWorkspace,
  jump,
}: {
  file: DocumentState
  edit: (value: string) => void
  save: () => void
  report: (msg: string) => void
  hidden?: boolean
  lspWorkspace?: string
  jump?: { line: number; query: string }
}) {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView>(null)
  const [settings, setSettings] = useState(false)
  const [reading, setReading] = useState(false)
  const markdown = /\.(?:md|markdown)$/i.test(file.path)
  const [config, setConfig] = useState(getConfig)
  const [pos, setPos] = useState({ line: 1, col: 1 })
  const callbacks = useRef({ edit, save, report })
  callbacks.current = { edit, save, report }
  const [service] = useState(() => new Compartment())
  const [prefs] = useState(() => new Compartment())
  useEffect(() => {
    const lang = new Compartment()
    const instance = new EditorView({
      parent: host.current!,
      doc: file.value,
      extensions: [
        colors,
        syntax,
        basicSetup,
        lang.of([]),
        service.of([]),
        prefs.of(preferences(config)),
        EditorView.contentAttributes.of({
          'aria-label': file.path,
          'aria-description': labels.tabHelp,
          tabindex: '0',
          autocorrect: 'off',
          autocapitalize: 'off',
          spellcheck: 'false',
        }),
        keymap.of([
          indentWithTab,
          {
            key: 'Mod-s',
            run: () => {
              callbacks.current.save()
              return true
            },
          },
        ]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) callbacks.current.edit(update.state.doc.toString())
          if (update.docChanged || update.selectionSet) {
            const pos = update.state.selection.main.head
            const ln = update.state.doc.lineAt(pos)
            setPos({ line: ln.number, col: pos - ln.from + 1 })
          }
        }),
      ],
    })
    view.current = instance
    setPos({ line: 1, col: 1 })
    void language(file.path)
      .then((value) => {
        if (view.current === instance) instance.dispatch({ effects: lang.reconfigure(value) })
      })
      .catch(() => callbacks.current.report(t.failed))
    return () => {
      instance.destroy()
      view.current = null
    }
  }, [file.path, file.generation, prefs, service])
  useEffect(() => {
    const instance = view.current
    if (!instance || !lspWorkspace || !/\.([cm]?[jt]s|[jt]sx)$/i.test(file.path)) return
    if (hidden) instance.dispatch(setDiagnostics(instance.state, []))
    instance.dispatch({
      effects: service.reconfigure(
        hidden
          ? []
          : languageClient(lspWorkspace, file.path, (msg) => callbacks.current.report(msg)),
      ),
    })
  }, [file.path, file.generation, lspWorkspace, hidden, service])
  useEffect(() => {
    view.current?.dispatch({ effects: prefs.reconfigure(preferences(config)) })
    try {
      localStorage.setItem(configKey, JSON.stringify(config))
    } catch {
      callbacks.current.report(labels.preferenceError)
    }
  }, [prefs, config])
  useEffect(() => {
    if (!hidden && !reading) view.current?.requestMeasure()
  }, [hidden, reading])
  useEffect(() => {
    const v = view.current
    if (!jump || !v) return
    setReading(false)
    const line = v.state.doc.line(Math.min(Math.max(1, jump.line), v.state.doc.lines))
    const offset = line.text.toLowerCase().indexOf(jump.query.toLowerCase())
    const anchor = Math.min(line.to, line.from + Math.max(0, offset))
    const head = offset < 0 ? anchor : Math.min(line.to, anchor + jump.query.length)
    v.dispatch({
      selection: { anchor, head },
      effects: EditorView.scrollIntoView(anchor, { y: 'center' }),
    })
    v.focus()
  }, [jump])
  function withView(fn: (v: EditorView) => void) {
    if (view.current) {
      fn(view.current)
      view.current.focus()
    }
  }
  function copy(v: EditorView) {
    const { from, to } = v.state.selection.main
    if (!navigator.clipboard) return report(t.noClipboard)
    void navigator.clipboard
      .writeText(from === to ? v.state.doc.toString() : v.state.sliceDoc(from, to))
      .catch(() => report(t.noClipboard))
  }
  function paste(v: EditorView) {
    if (!navigator.clipboard) return report(t.noClipboard)
    void navigator.clipboard
      .readText()
      .then((s) => {
        if (view.current === v) v.dispatch(v.state.replaceSelection(s))
      })
      .catch(() => report(t.noClipboard))
  }
  function input({ key, ctrl, alt }: CodingKey) {
    withView((v) => {
      if (ctrl && key === 's') return save()
      if (ctrl && key === 'c') return copy(v)
      if (ctrl && key === 'v') return paste(v)
      if (ctrl && key === 'f') {
        openSearchPanel(v)
        return
      }
      if (ctrl && key === 'z') {
        undo(v)
        return
      }
      if (ctrl && key === 'a') {
        selectAll(v)
        return
      }
      if (key === 'Tab') {
        indentMore(v)
        return
      }
      if (key === 'Escape') {
        if (!closeSearchPanel(v)) v.setTabFocusMode(2000)
        return
      }
      if (key === 'ArrowLeft') {
        cursorCharLeft(v)
        return
      }
      if (key === 'ArrowRight') {
        cursorCharRight(v)
        return
      }
      if (key === 'ArrowUp') {
        cursorLineUp(v)
        return
      }
      if (key === 'ArrowDown') {
        cursorLineDown(v)
        return
      }
      if (ctrl || alt) {
        v.contentDOM.dispatchEvent(
          new KeyboardEvent('keydown', { key, altKey: alt, ctrlKey: ctrl, bubbles: true }),
        )
        return
      }
      v.dispatch(v.state.replaceSelection(key))
    })
  }
  function format(v: EditorView) {
    try {
      const formatted =
        JSON.stringify(JSON.parse(v.state.doc.toString()), null, config.indent) + '\n'
      v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: formatted } })
    } catch (e) {
      report(String(e))
    }
  }
  return (
    <div className="doc" hidden={hidden}>
      <div
        ref={host}
        hidden={reading}
        dir="ltr"
        className="code"
        style={{ '--code-size': config.size + 'px' } as React.CSSProperties}
      />
      {reading && (
        <Suspense fallback={<Loading />}>
          <ReadingView text={file.value} />
        </Suspense>
      )}
      <div className="code-tools row">
        {markdown && (
          <IconButton
            icon={reading ? FilePenLine : BookOpen}
            label={reading ? labels.markdownEdit : labels.markdown}
            onClick={() => setReading(!reading)}
          />
        )}
        {!reading && (
          <>
            <span>
              {t.line} {pos.line}, {t.column} {pos.col}
            </span>
            <IconButton icon={Undo2} label={t.undo} onClick={() => withView(undo)} />
            <IconButton icon={Redo2} label={t.redo} onClick={() => withView(redo)} />
            <IconButton icon={Copy} label={t.copy} onClick={() => withView(copy)} />
            <IconButton icon={ClipboardPaste} label={t.paste} onClick={() => withView(paste)} />
            {file.path.endsWith('.json') && (
              <IconButton icon={Braces} label={t.format} onClick={() => withView(format)} />
            )}
            <IconButton
              icon={Search}
              label={t.find}
              onClick={() => view.current && openSearchPanel(view.current)}
            />
            <IconButton icon={Settings2} label={t.settings} onClick={() => setSettings(true)} />
          </>
        )}
      </div>
      {!reading && config.keys && <Keyboard send={input} symbols={config.symbols} />}
      {settings && (
        <Dialog title={t.settings} onClose={() => setSettings(false)}>
          <div className="stack">
            <label>
              {t.font} · {config.size}
              <input
                type="range"
                min="11"
                max="24"
                value={config.size}
                onChange={(e) => setConfig({ ...config, size: Number(e.target.value) })}
              />
            </label>
            <label>
              {t.indent} · {config.indent}
              <input
                type="range"
                min="1"
                max="8"
                value={config.indent}
                onChange={(e) => setConfig({ ...config, indent: Number(e.target.value) })}
              />
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={config.wrap}
                onChange={(e) => setConfig({ ...config, wrap: e.target.checked })}
              />
              {t.wrap}
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={config.keys}
                onChange={(e) => setConfig({ ...config, keys: e.target.checked })}
              />
              {t.accessory}
            </label>
            <label>
              {t.symbols}
              <input
                value={config.symbols}
                maxLength={60}
                onChange={(e) => setConfig({ ...config, symbols: e.target.value })}
              />
            </label>
          </div>
        </Dialog>
      )}
    </div>
  )
}
