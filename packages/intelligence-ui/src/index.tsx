import { useCallback, useEffect, useRef, useState } from 'react'
import Markdown from 'react-markdown'
import type { Overview, Task, NewTask, Intent, Mode } from '@devora/intelligence/contract'
import { copy as t } from './copy'
import { ContextPicker } from './ContextPicker'
import { follow, message, request } from './request'
import './intelligence.css'

interface Props {
  workspaceId: string
  filePath?: string | null
  csrf: string
  onFileChanged?: (path: string) => void
}

function active(task?: Task) {
  return !!task && ['queued', 'planning', 'executing', 'verifying'].includes(task.state)
}

function Reply({ task }: { task: Task }) {
  return (
    <article className="di-reply">
      <p className="di-user" dir="auto">
        {task.prompt}
      </p>
      <div className="di-meta">
        <strong className={task.state === 'failed' ? 'di-error' : 'di-highlight'}>
          {task.state === 'completed' && !task.diff ? t.answered : t.state[task.state]}
        </strong>
        <span dir="ltr">
          {task.model} · {task.file ?? t.root}
        </span>
      </div>
      {task.output && (
        <div className="di-output">
          <Markdown
            skipHtml
            disallowedElements={['img', 'a', 'video', 'iframe', 'audio']}
            unwrapDisallowed
          >
            {task.output}
          </Markdown>
        </div>
      )}
      <details
        key={task.state}
        open={task.intent === 'agent' || active(task) || task.state === 'failed'}
      >
        <summary>{t.timeline}</summary>
        <ol aria-live="polite">
          {task.activity.map((event, i) => (
            <li key={i}>{event.detail}</li>
          ))}
        </ol>
      </details>
      {task.diff && (
        <pre className="di-diff" dir="ltr" tabIndex={0} aria-label={t.changed}>
          {task.diff.split('\n').map((line, i) => (
            <span
              key={i}
              className={line.startsWith('+') ? 'di-ins' : line.startsWith('-') ? 'di-del' : ''}
            >
              {line + '\n'}
            </span>
          ))}
        </pre>
      )}
    </article>
  )
}

export function Intelligence(props: Props) {
  return <Panel key={props.workspaceId} {...props} />
}

function Panel({ workspaceId, filePath, csrf, onFileChanged }: Props) {
  const base = '/api/v1/workspaces/' + encodeURIComponent(workspaceId) + '/intelligence'
  const [overview, setOverview] = useState<Overview>()
  const [selectedMode, setMode] = useState<Mode>('auto')
  const mode = overview?.provider === 'self-hosted' ? 'private' : selectedMode
  const [intent, setIntent] = useState<Intent>('chat')
  const [prompt, setPrompt] = useState('')
  const [task, setTask] = useState<Task>()
  const [files, setFiles] = useState<string[]>()
  const [picker, setPicker] = useState(false)
  const [reviews, setReviews] = useState<Task[]>([])
  const [batching, setBatching] = useState(false)
  const queue = useRef<AbortController | null>(null)
  const selected = files ?? (filePath ? [filePath] : [])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState<'restore' | 'forget' | null>(null)
  const load = useCallback(async () => {
    const data = (await (await request(base)).json()) as Overview
    setOverview(data)
  }, [base])

  useEffect(() => {
    void load().catch((e) => setError(message(e)))
    return () => queue.current?.abort()
  }, [load])
  const streaming = active(task)
  const receive = useCallback((next: Task) => {
    setTask((current) =>
      current?.id === next.id && next.activity.length >= current.activity.length ? next : current,
    )
  }, [])
  useEffect(() => {
    if (!streaming || batching || !task?.id) return
    const controller = new AbortController()
    const { signal } = controller
    void follow(base + '/' + task.id, signal, receive).catch((e) => {
      if (!signal.aborted) setError(message(e))
    })
    return () => controller.abort()
  }, [streaming, batching, base, task?.id, receive])

  useEffect(() => {
    if (task && !streaming && !batching) {
      setReviews((old) => old.map((row) => (row.id === task.id ? task : row)))
      void load().catch((e) => setError(message(e)))
    }
  }, [task, load, streaming, batching])

  async function run(fn: () => Promise<void>) {
    setBusy(true)
    setError('')
    setConfirm(null)
    try {
      await fn()
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  function open(id: string) {
    setError('')
    setConfirm(null)
    if (!id) {
      setTask(undefined)
      setReviews([])
      setPrompt('')
      return
    }
    void run(async () => setTask(await (await request(base + '/' + id)).json()))
  }
  async function submit(body: NewTask, offlineOnly: boolean) {
    const result = await request(base, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
      body: JSON.stringify({ ...body, offlineOnly: offlineOnly || undefined }),
    })
    return (await result.json()) as Task
  }
  async function send(body: NewTask, selection?: string[]) {
    if (busy || queue.current) return
    await run(async () => {
      setReviews([])
      if (!selection || selection.length < 2) {
        const item = await submit(body, mock)
        setTask(item)
        setPrompt('')
        await load()
        return
      }
      if (!mock || selection.length > 4) throw new Error(t.unavailable)
      const controller = new AbortController()
      queue.current = controller
      setBatching(true)
      try {
        // Plan one file at a time. No approval, restore or retry is automatic.
        for (const file of selection) {
          if (controller.signal.aborted) break
          const item = await submit({ ...body, file }, true)
          setPrompt('')
          setTask(item)
          if (controller.signal.aborted) break
          const result = await follow(base + '/' + item.id, controller.signal, receive)
          setReviews((old) => [...old, result])
          if (active(result)) break
        }
      } catch (e) {
        if (!controller.signal.aborted) throw e
      } finally {
        queue.current = null
        setBatching(false)
      }
    })
  }
  function compose(text: string) {
    return send({ intent, mode, prompt: text, file: selected[0] }, selected)
  }
  function forget() {
    if (!task || confirm !== 'forget') return
    void run(async () => {
      await request(base + '/' + task.id, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify({ confirm: task.id }),
      })
      setTask(undefined)
      setReviews((old) => old.filter((item) => item.id !== task.id))
      setOverview(
        (old) => old && { ...old, tasks: old.tasks.filter((item) => item.id !== task.id) },
      )
      await load()
    })
  }
  function action(operation: 'approve' | 'restore' | 'cancel') {
    if (!task) return
    void run(async () => {
      const result = await request(base + '/' + task.id + '/' + operation, {
        method: 'POST',
        headers: { 'X-CSRF-Token': csrf },
      })
      const updated: Task = await result.json()
      setTask(updated)
      if (updated.file && operation !== 'cancel') onFileChanged?.(updated.file)
    })
  }
  const mock = overview?.provider === 'mock'
  const current = overview?.modes.find((m) => m.mode === mode)
  const enabled = intent === 'agent' ? current?.agent : current?.available
  const previousMode = overview?.modes.find((m) => m.mode === task?.mode)
  const sameProvider = task && task.model === overview?.model
  const retryAllowed =
    sameProvider && (task.intent === 'agent' ? previousMode?.agent : previousMode?.available)
  const waiting = task?.state === 'awaiting_approval'
  const agent = intent === 'agent'
  const sample = agent ? t.example : selected.length ? t.summary : t.overview
  const missing = agent && !selected.length
  return (
    <section className="di-root" aria-label={t.title}>
      <div className="di-wrap">
        <div className="di-bar">
          <h2>{t.title}</h2>
          <select
            aria-label={t.history}
            disabled={busy}
            value={task?.id ?? ''}
            onChange={(event) => open(event.target.value)}
          >
            <option value="">{task ? t.newTask : t.history}</option>
            {overview?.tasks.map((item) => (
              <option key={item.id} value={item.id}>
                {item.file && item.file + ' · '}
                {item.prompt.slice(0, 56)}
              </option>
            ))}
          </select>
        </div>
        {overview && (
          <div className="di-meta">
            <span className="di-badge">
              {mock || !overview.model ? t.providers[overview.provider] : overview.model}
            </span>
            <span title={t.unitHelp}>
              {t.units} · {overview.budget.used.toLocaleString()} /{' '}
              {overview.budget.limit.toLocaleString()}
            </span>
          </div>
        )}
        {error && (
          <div role="alert" className="di-error">
            {error}{' '}
            <button disabled={busy} onClick={() => (task ? open(task.id) : void run(load))}>
              {t.retry}
            </button>
          </div>
        )}
        {!overview && !error && <p role="status">{t.loading}</p>}
        {overview && (
          <>
            {(batching || reviews.length > 0) && (
              <div className="di-reviews" role="group" aria-label={t.results}>
                {batching && (
                  <div className="di-meta">
                    <span role="status">
                      {t.planned} · {reviews.length} / {selected.length}
                    </span>
                    <button onClick={() => queue.current?.abort()}>{t.stopQueue}</button>
                  </div>
                )}
                {reviews.map((row) => (
                  <button
                    key={row.id}
                    disabled={busy}
                    aria-pressed={task?.id === row.id}
                    onClick={() => open(row.id)}
                  >
                    <span dir="ltr">{row.file}</span>
                    <span>{t.state[row.state]}</span>
                  </button>
                ))}
              </div>
            )}
            <div className="di-body">
              {task ? (
                <Reply task={task} />
              ) : (
                <div className="di-empty">
                  <svg
                    viewBox="0 0 40 40"
                    width="42"
                    height="42"
                    aria-hidden="true"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M23 3 7 19h13l-3 18 16-19H20Z" />
                    <path d="m5 29 7-7m15-10 6-6" />
                  </svg>
                  <h3>{agent ? t.patch : t.explain}</h3>
                  <p>
                    {missing ? t.choose : mock ? (agent ? t.replace : t.inspect) : t.permission}
                  </p>
                  {mock && !missing && (
                    <button
                      className="di-hint"
                      onClick={() => (agent ? setPrompt(sample) : void compose(sample))}
                      disabled={busy || !enabled}
                    >
                      {sample}
                    </button>
                  )}
                </div>
              )}
            </div>
            {task && !batching && (
              <div className="di-actions">
                {waiting && (
                  <>
                    <button disabled={busy} onClick={() => action('cancel')}>
                      {t.reject}
                    </button>
                    <button
                      className="di-primary"
                      disabled={busy || !task.diff || !sameProvider || !previousMode?.agent}
                      onClick={() => action('approve')}
                    >
                      {t.approve}
                    </button>
                  </>
                )}
                {['queued', 'planning'].includes(task.state) && (
                  <button disabled={busy} onClick={() => action('cancel')}>
                    {t.stop}
                  </button>
                )}
                {task.canRestore &&
                  sameProvider &&
                  previousMode?.agent &&
                  confirm !== 'forget' &&
                  (confirm === 'restore' ? (
                    <>
                      <span>{t.confirm}</span>
                      <button disabled={busy} onClick={() => setConfirm(null)}>
                        {t.no}
                      </button>
                      <button disabled={busy} onClick={() => action('restore')}>
                        {t.yes}
                      </button>
                    </>
                  ) : (
                    <button disabled={busy} onClick={() => setConfirm('restore')}>
                      {t.restore}
                    </button>
                  ))}
                {!streaming &&
                  !waiting &&
                  confirm !== 'restore' &&
                  (confirm === 'forget' ? (
                    <>
                      <span>{t.confirmForget}</span>
                      <button disabled={busy} onClick={() => setConfirm(null)}>
                        {t.no}
                      </button>
                      <button disabled={busy} onClick={forget}>
                        {t.delete}
                      </button>
                    </>
                  ) : (
                    <button disabled={busy} onClick={() => setConfirm('forget')}>
                      {t.forget}
                    </button>
                  ))}
                {!confirm &&
                  retryAllowed &&
                  (task.state === 'failed' || task.state === 'cancelled') && (
                    <button
                      disabled={busy}
                      onClick={() =>
                        void send({
                          intent: task.intent,
                          prompt: task.prompt,
                          file: task.file,
                          mode: task.mode,
                        })
                      }
                    >
                      {t.retry}
                    </button>
                  )}
                {!confirm && !streaming && !waiting && (
                  <button disabled={busy} onClick={() => open('')}>
                    {t.newTask}
                  </button>
                )}
              </div>
            )}
            {!confirm && !waiting && !streaming && !batching && (
              <form
                onSubmit={(event) => {
                  event.preventDefault()
                  if (!busy && enabled && !missing && prompt.trim()) void compose(prompt)
                }}
              >
                <div className="di-tools">
                  <div className="di-segment">
                    {(['chat', 'agent'] as const).map((v) => (
                      <button
                        type="button"
                        key={v}
                        disabled={v === 'agent' && !current?.agent}
                        aria-pressed={intent === v}
                        onClick={() => setIntent(v)}
                      >
                        {t[v]}
                      </button>
                    ))}
                  </div>
                  <select
                    value={mode}
                    aria-label={t.mode}
                    onChange={(event) => setMode(event.target.value as Mode)}
                  >
                    {overview.modes.map((m) => (
                      <option key={m.mode} value={m.mode} disabled={!m.available}>
                        {t.model[m.mode]}
                        {m.available ? '' : ' · ' + t.unavailable}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="di-composer">
                  <div className="di-file">
                    <span dir="ltr">
                      {t.context} · {selected.join(' · ') || t.root}
                    </span>
                    <button type="button" disabled={busy} onClick={() => setPicker(true)}>
                      {t.selectFiles}
                    </button>
                  </div>
                  {picker && (
                    <ContextPicker
                      base={base}
                      selection={selected}
                      multiple={mock}
                      onClose={(next) => {
                        if (next) setFiles(next)
                        setPicker(false)
                      }}
                    />
                  )}
                  <textarea
                    aria-label={t.ask}
                    rows={2}
                    value={prompt}
                    onChange={(event) => setPrompt(event.target.value)}
                    maxLength={2048}
                    placeholder={missing ? t.choose : mock ? sample : t.ask}
                    onKeyDown={(event) => {
                      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter')
                        event.currentTarget.form?.requestSubmit()
                    }}
                  />
                  <button
                    className="di-primary"
                    disabled={busy || !enabled || missing || !prompt.trim()}
                  >
                    {busy ? t.loading : t.submit}
                  </button>
                </div>
                {selected.length > 1 && <small>{t.batchHint}</small>}
                {overview.provider === 'self-hosted' && (
                  <small>{current?.agent ? t.local : t.readOnly}</small>
                )}
                <small>{t.privacy}</small>
              </form>
            )}
          </>
        )}
      </div>
    </section>
  )
}
