import { useEffect, useState } from 'react'
import { FilePlus2, PencilLine } from 'lucide-react'
import { api, explain, filePath, RequestError, workspacePath, type Source } from './api'
import { Dialog, ErrorText, Loading } from './ui'
import { editorCopy as copy } from './editorCopy'
import { supportedText } from './editorState'
import { t } from './i18n'

type Props = {
  id: string
  csrf: string
  draft: Source & { value: string }
  paths: string[]
  close: () => void
  resolve: (source: Source, value: string) => void
}

export function Review({ id, csrf, draft, paths, close, resolve }: Props) {
  const [remote, setRemote] = useState<Source>()
  const [failure, setFailure] = useState('')
  const [retry, setRetry] = useState(0)
  const [original, setOriginal] = useState(false)
  const [value, setValue] = useState(draft.value)
  const [copying, setCopying] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    void api<Source>(filePath(id, draft.path), { signal: controller.signal })
      .then((source) => {
        if (controller.signal.aborted) return
        if (!supportedText(source.content) || !source.revision || source.path !== draft.path)
          throw new Error(t.unsupported)
        setRemote(source)
      })
      .catch((e) => {
        if (!controller.signal.aborted)
          setFailure(e instanceof RequestError && e.status === 404 ? copy.missing : explain(e))
      })
    return () => controller.abort()
  }, [id, draft.path, retry])

  function dismiss() {
    if (!pending && (value === draft.value || confirm(copy.discard))) close()
  }
  async function createCopy(path: string) {
    if (pending) return
    if (paths.includes(path)) return setError(copy.copyOpen)
    setPending(true)
    setError('')
    try {
      // Null is a create-only precondition. A competing save must never replace a file.
      const { revision } = await api<{ revision: string }>(workspacePath(id) + '/files', {
        method: 'PUT',
        csrf,
        body: { path, content: value, revision: null },
      })
      resolve({ path, content: value, revision }, value)
    } catch (e) {
      setError(e instanceof RequestError && e.status === 409 ? copy.copyExists : explain(e))
    } finally {
      setPending(false)
    }
  }
  const invalid = !supportedText(value)
  return (
    <Dialog title={copy.review} onClose={dismiss}>
      <div className="draft-review">
        <bdi className="truncate" title={draft.path}>
          {draft.path}
        </bdi>
        {failure ? (
          <>
            <ErrorText message={failure} />
            <button
              className="secondary"
              onClick={() => {
                setFailure('')
                setRetry((n) => n + 1)
              }}
            >
              {t.retry}
            </button>
          </>
        ) : remote ? (
          <>
            <div className="row">
              <button aria-pressed={!original} onClick={() => setOriginal(false)}>
                {copy.workspace}
              </button>
              <button aria-pressed={original} onClick={() => setOriginal(true)}>
                {copy.previous}
              </button>
            </div>
            <pre
              dir="ltr"
              role="region"
              tabIndex={0}
              aria-label={original ? copy.previous : copy.workspace}
            >
              {original ? draft.content : remote.content}
            </pre>
            <p>{copy.reviewHint}</p>
          </>
        ) : (
          <Loading />
        )}
        <label>
          {copy.modified}
          <textarea
            rows={6}
            dir="ltr"
            disabled={pending}
            spellCheck={false}
            autoCorrect="off"
            autoCapitalize="none"
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
        </label>
        <ErrorText message={invalid ? t.unsupported : error} />
        {copying || failure ? (
          <form
            className="draft-review"
            onSubmit={(e) => {
              e.preventDefault()
              void createCopy(String(new FormData(e.currentTarget).get('path')))
            }}
          >
            <p>{copy.copyHint}</p>
            <label>
              {copy.copyPath}
              <input
                name="path"
                disabled={pending}
                required
                dir="ltr"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={512}
                defaultValue={draft.path + '.copy'}
              />
            </label>
            <div className="row">
              <button className="primary" disabled={pending || invalid}>
                <FilePlus2 />
                {copy.copy}
              </button>
              {remote && (
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => {
                    setError('')
                    setCopying(false)
                  }}
                >
                  {t.cancel}
                </button>
              )}
            </div>
          </form>
        ) : (
          <div className="row">
            <button
              className="primary"
              disabled={!remote || invalid}
              onClick={() => {
                if (remote) resolve(remote, value)
              }}
            >
              <PencilLine />
              {copy.stage}
            </button>
            <button onClick={() => setCopying(true)}>{copy.copy}</button>
          </div>
        )}
      </div>
    </Dialog>
  )
}
