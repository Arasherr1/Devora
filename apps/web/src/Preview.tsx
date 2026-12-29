import { useState } from 'react'
import { RefreshCw, Globe2, Smartphone, Tablet, Monitor } from 'lucide-react'
import { api, explain, workspacePath } from './api'
import { ErrorText, IconButton } from './ui'
import { t } from './i18n'

export default function Preview({
  id,
  csrf,
  storage,
  enabled,
}: {
  id: string
  csrf: string
  storage: boolean
  enabled: boolean
}) {
  const [port, setPort] = useState('3000')
  const [url, setUrl] = useState('')
  const [width, setWidth] = useState('100%')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function load() {
    setBusy(true)
    setError('')
    try {
      const { url } = await api<{ url: string }>(workspacePath(id) + '/preview', {
        body: { port: Number(port) },
        csrf,
      })
      const target = new URL(url)
      if (target.origin === location.origin || target.origin !== 'http://127.0.0.1:4200')
        throw new Error(t.badURL)
      setUrl(target.href)
    } catch (e) {
      setError(explain(e))
    } finally {
      setBusy(false)
    }
  }
  if (!enabled)
    return (
      <div className="empty">
        <Globe2 />
        <p>{t.offPreview}</p>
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
        {!url ? (
          <button className="primary" disabled={busy}>
            {busy ? t.loading : t.openPreview}
          </button>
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
          </>
        )}
      </form>
      <ErrorText message={error} />
      {url ? (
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
