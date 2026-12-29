import { useState, useEffect } from 'react'
import { RefreshCw } from 'lucide-react'
import { api, explain } from './api'
import { t } from './i18n'
import { ErrorText, IconButton, Loading } from './ui'

type Usage = {
  active: number
  limit: number
  queued: number
  cores: number
  memoryMb: number
  reservedDiskMb: number
  storageBytes: number
  aiRequests: number
  aiUnits: number
}
export default function UsagePanel() {
  const [data, setData] = useState<Usage>()
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    setData(undefined)
    setError('')
    api<Usage>('/usage', { signal: controller.signal })
      .then(setData)
      .catch((e) => {
        if (!controller.signal.aborted) setError(explain(e))
      })
    return () => controller.abort()
  }, [refresh])
  const n = (v: number) => v.toLocaleString(document.documentElement.lang)
  return (
    <section className="admin stack" aria-label={t.usageHeading}>
      <div className="row between">
        <h2>{t.usageHeading}</h2>
        <IconButton
          icon={RefreshCw}
          label={t.refresh}
          disabled={!data && !error}
          onClick={() => setRefresh(refresh + 1)}
        />
      </div>
      {error ? (
        <ErrorText message={error} />
      ) : !data ? (
        <Loading />
      ) : (
        <>
          <dl>
            {[
              [t.activeCount, data.active + ' / ' + data.limit],
              [t.queued, n(data.queued)],
              [t.cpu, n(data.cores)],
              [t.memory, n(data.memoryMb)],
              [t.diskReserved, n(data.reservedDiskMb)],
              [t.storageUsed, n(data.storageBytes)],
              [t.aiRequests, n(data.aiRequests)],
              [t.aiMeter, n(data.aiUnits)],
            ].map(([key, val]) => (
              <div className="row between" key={key}>
                <dt>{key}</dt>
                <dd>{val}</dd>
              </div>
            ))}
          </dl>
          <small>{t.meterNote}</small>
        </>
      )}
    </section>
  )
}
