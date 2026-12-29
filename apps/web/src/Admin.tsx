import { useCallback, useEffect, useState } from 'react'
import { RefreshCw, Shield } from 'lucide-react'
import { api, explain, date, type Auth } from './api'
import { t } from './i18n'
import { Status, ErrorText, Loading, IconButton } from './ui'

type Snapshot = {
  draining: boolean
  capacity: {
    cores: number
    memoryMb: number
    usedCores: number
    usedMb: number
    diskMb: number
    reservedDiskMb: number
    storageBytes: number
    queued: number
    aiUnits: number
  }
  users: { id: string; name: string; suspended: boolean; activeLimit: number }[]
  workspaces: { id: string; name: string; state: string; profile: string; userId: string }[]
  events: { action: string; createdAt: string; actor: string | null }[]
}
export default function Admin({ auth }: { auth: Auth }) {
  const [data, setData] = useState<Snapshot>()
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const load = useCallback(async () => {
    setBusy(true)
    setError('')
    try {
      setData(await api<Snapshot>('/admin'))
    } catch (e) {
      setError(explain(e))
    } finally {
      setBusy(false)
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load])
  async function update(path: string, body: unknown, method = 'PATCH') {
    setBusy(true)
    setError('')
    try {
      await api('/admin' + path, { method, body, csrf: auth.csrf })
      await load()
    } catch (e) {
      setError(explain(e))
    } finally {
      setBusy(false)
    }
  }
  const c = data?.capacity
  return (
    <section className="admin stack">
      <header className="row">
        <Shield />
        <h2>{t.admin}</h2>
        <IconButton icon={RefreshCw} label={t.refresh} onClick={load} disabled={busy} />
      </header>
      <ErrorText message={error} />
      {busy && <Loading />}
      {data && c && (
        <>
          <h3>{t.usage}</h3>
          <dl>
            {[
              [t.cpu, c.usedCores + ' / ' + c.cores],
              [t.memory, c.usedMb + ' / ' + c.memoryMb],
              [t.diskReserved, c.reservedDiskMb + ' / ' + c.diskMb],
              [t.storageUsed, c.storageBytes],
              [t.queued, c.queued],
              [t.aiUnits, c.aiUnits],
            ].map(([label, value]) => (
              <div className="row between" key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <button
            className="secondary"
            disabled={busy}
            onClick={() => update('', { draining: !data.draining })}
          >
            {data.draining ? t.accept : t.drain}
          </button>
          <h3>{t.users}</h3>
          {data.users.map((user) => (
            <div key={user.id} className="admin-item">
              <strong>{user.name}</strong>
              <small>{user.id}</small>
              <form
                className="inline-form"
                onSubmit={(e) => {
                  e.preventDefault()
                  void update('/users/' + user.id, {
                    activeLimit: Number(new FormData(e.currentTarget).get('limit')),
                  })
                }}
              >
                <label>
                  {t.limit}
                  <input
                    key={user.activeLimit}
                    type="number"
                    min="0"
                    max="12"
                    name="limit"
                    defaultValue={user.activeLimit}
                    required
                  />
                </label>
                <button className="secondary" disabled={busy}>
                  {t.save}
                </button>
              </form>
              {user.id !== auth.user.id && (
                <button
                  className={user.suspended ? 'secondary' : 'danger'}
                  disabled={busy}
                  onClick={() => {
                    if (user.suspended || confirm(t.confirmSuspend + ' ' + user.name))
                      void update('/users/' + user.id, { suspended: !user.suspended })
                  }}
                >
                  {user.suspended ? t.enable : t.disable}
                </button>
              )}
            </div>
          ))}
          <h3>{t.workspaces}</h3>
          {!data.workspaces.length && <p>{t.empty}</p>}
          {data.workspaces.map((w) => (
            <div key={w.id} className="admin-item">
              <strong>{w.name}</strong>
              <small>{w.id}</small>
              <Status state={w.state} />
              <small>
                {w.profile} · {w.userId}
              </small>
              {['running', 'queued', 'failed'].includes(w.state) && (
                <button
                  className="danger"
                  disabled={busy}
                  onClick={() => {
                    if (confirm(t.confirmStop + ' ' + w.name))
                      void update('/workspaces/' + w.id + '/stop', { confirm: 'STOP' }, 'POST')
                  }}
                >
                  {t.stopNow}
                </button>
              )}
            </div>
          ))}
          <h3>{t.events}</h3>
          {!data.events.length && <p>{t.noEvents}</p>}
          {data.events.map((event, i) => (
            <div key={i} className="admin-item">
              <strong>{event.action}</strong>
              <small>
                {date(event.createdAt)} · {event.actor}
              </small>
            </div>
          ))}
        </>
      )}
    </section>
  )
}
