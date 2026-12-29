import { useEffect, useRef, useState } from 'react'
import type { ContextPage } from '@devora/intelligence/contract'
import { copy as t } from './copy'
import { message, request } from './request'

interface Props {
  base: string
  selection: string[]
  multiple: boolean
  onClose(files?: string[]): void
}

export function ContextPicker({ base, selection, multiple, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [files, setFiles] = useState(selection)
  const [path, setPath] = useState('')
  const [offsets, setOffsets] = useState([0])
  const [page, setPage] = useState<ContextPage>()
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const offset = offsets.at(-1)!
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  useEffect(() => {
    const controller = new AbortController()
    const signal = controller.signal
    setPage(undefined)
    setError('')
    const query = new URLSearchParams({ path, offset: String(offset) })
    request(base + '/context?' + query, { signal })
      .then((response) => response.json())
      .then((value: ContextPage) => {
        if (!signal.aborted) setPage(value)
      })
      .catch((e) => {
        if (!signal.aborted) setError(message(e))
      })
    return () => controller.abort()
  }, [base, path, offset, retry])
  function browse(folder: string) {
    setPath(folder)
    setOffsets([0])
  }
  return (
    <dialog
      ref={dialog}
      className="di-picker"
      aria-label={t.selectFiles}
      onCancel={() => onClose()}
    >
      <h3>{t.selectFiles}</h3>
      <small>{multiple ? t.multiple : t.single}</small>
      <div className="di-meta">
        <strong dir="ltr">{path || t.root}</strong>
        {path && (
          <button type="button" onClick={() => browse(path.split('/').slice(0, -1).join('/'))}>
            {t.up}
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="di-error">
          {error}{' '}
          <button type="button" onClick={() => setRetry((v) => v + 1)}>
            {t.retry}
          </button>
        </p>
      )}
      {!error && !page && <p role="status">{t.loading}</p>}
      {page && (
        <div className="di-choices" key={path + offset}>
          {!page.entries.length && <p>{t.empty}</p>}
          {page.entries.map((entry) => {
            if (entry.kind === 'directory')
              return (
                <button key={entry.path} type="button" onClick={() => browse(entry.path)} dir="ltr">
                  {entry.name}/
                </button>
              )
            const selected = files.includes(entry.path)
            return (
              <label key={entry.path}>
                <input
                  type="checkbox"
                  checked={selected}
                  disabled={multiple && !selected && files.length >= 4}
                  onChange={() =>
                    setFiles(
                      selected
                        ? files.filter((path) => path !== entry.path)
                        : multiple
                          ? [...files, entry.path]
                          : [entry.path],
                    )
                  }
                />
                <span dir="ltr">{entry.name}</span>
              </label>
            )
          })}
          <div className="di-meta">
            {offset > 0 && (
              <button type="button" onClick={() => setOffsets(offsets.slice(0, -1))}>
                {t.previous}
              </button>
            )}
            {page.nextOffset !== null && (
              <button type="button" onClick={() => setOffsets([...offsets, page.nextOffset!])}>
                {t.next}
              </button>
            )}
          </div>
        </div>
      )}
      <div className="di-meta">
        <span dir="ltr">{files.join(' · ') || t.root}</span>
        {files.length > 0 && (
          <button type="button" onClick={() => setFiles([])}>
            {t.clear}
          </button>
        )}
      </div>
      <div className="di-actions">
        <button type="button" onClick={() => onClose()}>
          {t.no}
        </button>
        <button type="button" className="di-primary" onClick={() => onClose(files)}>
          {t.use}
        </button>
      </div>
    </dialog>
  )
}
