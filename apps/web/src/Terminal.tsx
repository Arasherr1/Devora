import { useEffect, useState, useRef } from 'react'
import { Terminal as XTerm } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { Plus, RefreshCw, Settings2, Copy, ClipboardPaste } from 'lucide-react'
import { Keyboard, type CodingKey } from './Keyboard'
import { IconButton, Dialog, ErrorText } from './ui'
import { t } from './i18n'
import { uid, base, workspacePath } from './api'
import '@xterm/xterm/css/xterm.css'

const escape: Record<string, string> = {
  ArrowLeft: '\x1b[D',
  ArrowRight: '\x1b[C',
  ArrowUp: '\x1b[A',
  ArrowDown: '\x1b[B',
  Escape: '\x1b',
  Tab: '\t',
}
export default function Terminal({ id, storageKey }: { id: string; storageKey: string }) {
  const key = storageKey + ':terminal'
  const [sessions, setSessions] = useState<string[]>(
    () => JSON.parse(sessionStorage.getItem(key) || 'null') ?? [uid()],
  )
  const [session, setSession] = useState(sessions[0])
  const [status, setStatus] = useState<string>(t.connecting)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [settings, setSettings] = useState(false)
  const [scrollback, setScrollback] = useState(1500)
  const [symbols, setSymbols] = useState('(){}[]|/\'"&;:_-*?!$~')
  const term = useRef<XTerm>(null)
  const host = useRef<HTMLDivElement>(null)
  useEffect(() => {
    sessionStorage.setItem(key, JSON.stringify(sessions))
  }, [sessions, key])
  useEffect(() => {
    if (term.current) term.current.options.scrollback = scrollback
  }, [scrollback])
  useEffect(() => {
    let alive = true
    let stopped = false
    let timer: number | undefined
    let attempts = 0
    let pending = 0
    let socket: WebSocket
    const terminal = new XTerm({
      cursorBlink: false,
      fontSize: 13,
      fontFamily: '"JetBrains Mono Variable", monospace',
      scrollback,
      theme: { background: '#0b0c11', foreground: '#eceafa', cursor: '#b09af5' },
      allowProposedApi: false,
      screenReaderMode: true,
    })
    term.current = terminal
    const fit = new FitAddon()
    terminal.loadAddon(fit)
    terminal.open(host.current!)
    fit.fit()
    const observer = new ResizeObserver(() => fit.fit())
    observer.observe(host.current!)
    function overflow() {
      stopped = true
      setStatus(t.disconnected)
      setError(t.overflow)
      socket.close()
    }
    function send(message: unknown) {
      if (socket?.readyState !== WebSocket.OPEN) return
      if (socket.bufferedAmount > 131072) return overflow()
      socket.send(JSON.stringify(message))
    }
    terminal.onData((data) => {
      if (data.length > 8192) {
        setError(t.overflow)
        return
      }
      send({ type: 'input', data })
    })
    terminal.onResize(({ rows, cols }) => send({ type: 'resize', rows, cols }))
    function attach() {
      setStatus(attempts ? t.reconnecting : t.connecting)
      setError('')
      const url = new URL(
        base + workspacePath(id) + '/terminal?session=' + session,
        location.origin,
      )
      url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
      socket = new WebSocket(url)
      socket.onopen = () => {
        if (!alive) return
        setStatus(t.connected)
        send({ type: 'resize', cols: terminal.cols, rows: terminal.rows })
      }
      socket.onmessage = (event) => {
        if (!alive || stopped) return
        if (typeof event.data !== 'string' || event.data.length > 262144) return overflow()
        try {
          const msg = JSON.parse(event.data)
          if (msg.type === 'output' && typeof msg.data === 'string') {
            const bytes = msg.data.length
            pending += bytes
            if (pending > 524288) return overflow()
            terminal.write(msg.data, () => {
              pending -= bytes
            })
          } else if (msg.type === 'exit' && Number.isInteger(msg.code)) {
            stopped = true
            setStatus(t.exited + ' · ' + msg.code)
            socket.close()
          }
        } catch {
          overflow()
        }
      }
      socket.onclose = () => {
        if (!alive || stopped) return
        setStatus(t.disconnected)
        if (attempts++ < 4) timer = window.setTimeout(attach, 500 * 2 ** attempts)
      }
    }
    attach()
    return () => {
      alive = false
      clearTimeout(timer)
      observer.disconnect()
      socket.close()
      terminal.dispose()
      term.current = null
    }
  }, [id, session, retry])
  function input({ key, ctrl, alt }: CodingKey) {
    const text =
      escape[key] ?? (ctrl ? String.fromCharCode(key.toUpperCase().charCodeAt(0) & 31) : key)
    term.current?.input((alt ? '\x1b' : '') + text, true)
    term.current?.focus()
  }
  return (
    <div className="terminal-pane" dir="ltr">
      <div className="term-tools row">
        {sessions.map((s, i) => (
          <button key={s} aria-pressed={session === s} onClick={() => setSession(s)}>
            {i + 1}
          </button>
        ))}
        <IconButton
          icon={Plus}
          label={t.newTerm}
          disabled={sessions.length >= 4}
          onClick={() => {
            const s = uid()
            setSessions([...sessions, s])
            setSession(s)
          }}
        />
        <IconButton icon={RefreshCw} label={t.retry} onClick={() => setRetry(retry + 1)} />
        <IconButton
          icon={Copy}
          label={t.copy}
          onClick={() =>
            navigator.clipboard
              ?.writeText(term.current?.getSelection() ?? '')
              .catch(() => setError(t.noClipboard))
          }
        />
        <IconButton
          icon={ClipboardPaste}
          label={t.paste}
          onClick={() =>
            navigator.clipboard
              ?.readText()
              .then((text) => term.current?.paste(text))
              .catch(() => setError(t.noClipboard))
          }
        />
        <IconButton icon={Settings2} label={t.settings} onClick={() => setSettings(true)} />
        <small role="status">{status}</small>
      </div>
      <ErrorText message={error} />
      <div className="term-body" ref={host} />
      <Keyboard send={input} symbols={symbols} />
      {settings && (
        <Dialog title={t.terminal} onClose={() => setSettings(false)}>
          <div className="stack">
            <label>
              {t.scrollback} · {scrollback}
              <input
                type="range"
                min={200}
                max={5000}
                step={100}
                value={scrollback}
                onChange={(e) => setScrollback(Number(e.target.value))}
              />
            </label>
            <label>
              {t.symbols}
              <input maxLength={60} value={symbols} onChange={(e) => setSymbols(e.target.value)} />
            </label>
            <p>{t.sessionsLimit}</p>
          </div>
        </Dialog>
      )}
    </div>
  )
}
