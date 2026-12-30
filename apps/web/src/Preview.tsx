import { useState, useEffect, useRef, useCallback } from 'react'
import { acceptedTicket, previewViewer, openViewer, type Ticket } from './previewPolicy'
import { X, RefreshCw, Globe2, Smartphone, Tablet, Monitor } from 'lucide-react'
import { api, explain, workspacePath } from './api'
import { ErrorText, IconButton } from './ui'
import { t } from './i18n'

export default function Preview({
  id,
  csrf,
  storage,
  enabled,
  previewPort,
}: {
  id: string
  csrf: string
  storage: boolean
  enabled: boolean
  previewPort?: number
}) {
  const bridge = (
    window as Window & { ReactNativeWebView?: { postMessage: (value: string) => void } }
  ).ReactNativeWebView
  const viewer = previewViewer(bridge, navigator.userAgent, location.origin, previewPort)
  const [port, setPort] = useState('3000')
  const [ticket, setTicket] = useState<Ticket>()
  const url = ticket?.url
  const current = useRef<Ticket | undefined>(undefined)
  const mounted = useRef(false)
  const revoke = useCallback(
    (grant: Ticket) =>
      api(workspacePath(id) + '/preview/' + encodeURIComponent(grant.id), {
        csrf,
        method: 'DELETE',
        signal: AbortSignal.timeout(15000),
      }),
    [id, csrf],
  )
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      if (current.current) void revoke(current.current).catch(() => {})
    }
  }, [revoke])
  useEffect(() => {
    if (!ticket) return
    const timer = setTimeout(() => {
      if (current.current === ticket) {
        current.current = undefined
        setTicket(undefined)
        setError(t.expiredPreview)
      }
    }, ticket.expires - Date.now())
    return () => clearTimeout(timer)
  }, [ticket])
  const [width, setWidth] = useState('100%')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function close() {
    if (!current.current || busy) return
    setBusy(true)
    setError('')
    try {
      await revoke(current.current)
      current.current = undefined
      setTicket(undefined)
    } catch (e) {
      setError(explain(e))
    } finally {
      setBusy(false)
    }
  }
  async function load() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      // Keep the old grant available for retry if revocation fails.
      if (current.current) {
        await revoke(current.current)
        current.current = undefined
        setTicket(undefined)
        if (!mounted.current) return
      }
      const grant = await api<Ticket>(workspacePath(id) + '/preview', {
        body: { port: Number(port) },
        signal: AbortSignal.timeout(15000),
        csrf,
      })
      if (!acceptedTicket(grant, previewPort)) throw new Error(t.badURL)
      if (!mounted.current) {
        await revoke(grant)
        return
      }
      current.current = grant
      setTicket(grant)
      if (viewer === 'native' && bridge) {
        try {
          openViewer(bridge, grant)
        } catch {
          setError(t.nativePreviewUnavailable)
        }
      }
    } catch (e) {
      setError(explain(e))
    } finally {
      setBusy(false)
    }
  }
  if (!enabled || viewer === 'unsupported')
    return (
      <div className="empty">
        <Globe2 />
        <p>{enabled ? t.nativePreviewUnavailable : t.offPreview}</p>
      </div>
    )
  return (
    <div className="preview-pane">
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault()
          void load()
        }}
      >
        {!storage && (
          <input
            type="number"
            min={1024}
            max={65535}
            required
            aria-label={t.previewPort}
            value={port}
            onChange={(e) => setPort(e.target.value)}
          />
        )}
        {!url || viewer === 'native' ? (
          <>
            <button className="primary" disabled={busy}>
              {busy ? t.loading : t.openPreview}
            </button>
            {url && <IconButton icon={X} label={t.closePreview} onClick={close} disabled={busy} />}
          </>
        ) : (
          <>
            <IconButton icon={RefreshCw} label={t.refresh} onClick={load} disabled={busy} />
            <IconButton
              icon={Smartphone}
              label={t.mobile}
              aria-pressed={width === '390px'}
              onClick={() => setWidth('390px')}
            />
            <IconButton
              icon={Tablet}
              label={t.tablet}
              aria-pressed={width === '768px'}
              onClick={() => setWidth('768px')}
            />
            <IconButton
              icon={Monitor}
              label={t.fit}
              aria-pressed={width === '100%'}
              onClick={() => setWidth('100%')}
            />
            <IconButton icon={X} label={t.closePreview} onClick={close} disabled={busy} />
          </>
        )}
      </form>
      <ErrorText message={error} />
      {url && viewer === 'native' ? (
        <div className="empty">
          <Globe2 />
          <p>{t.nativePreviewActive}</p>
        </div>
      ) : url ? (
        <div className="frame">
          <iframe
            title={t.previewFrame}
            src={url}
            style={{ width }}
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
          />
        </div>
      ) : (
        <div className="empty">
          <Globe2 />
          <p>{storage ? t.staticHint : t.previewHint}</p>
        </div>
      )}
    </div>
  )
}
