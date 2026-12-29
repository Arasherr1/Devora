import { useCallback, useEffect, useState } from 'react'
import Markdown from 'react-markdown'
import type { Overview, Task, NewTask, Intent, Mode } from '@devora/intelligence/contract'
import { copy as t } from './copy'
import './intelligence.css'

interface Props {
  workspaceId: string
  filePath?: string | null
  csrf: string
  onFileChanged?: (path: string) => void
}

async function request(url: string, options: RequestInit = {}) {
  const r = await fetch(url, { ...options, cache: 'no-store', credentials: 'same-origin' })
  if (!r.ok) {
    if (r.status === 401) window.dispatchEvent(new Event('devora:expired'))
    throw new Error((await r.json().catch(() => null))?.error ?? t.network)
  }
  return r
}
function message(error: unknown) {
  return error instanceof TypeError ? t.network : error instanceof Error ? error.message : t.network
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
          {t.state[task.state]}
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
  const [mode, setMode] = useState<Mode>('auto')
  const [intent, setIntent] = useState<Intent>('chat')
  const [prompt, setPrompt] = useState('')
  const [task, setTask] = useState<Task>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(false)
  const load = useCallback(async () => {
    const data = (await (await request(base)).json()) as Overview
    setOverview(data)
  }, [base])

  useEffect(() => {
    void load().catch((e) => setError(message(e)))
  }, [load])
  const streaming = active(task)
  useEffect(() => {
    if (!streaming || !task?.id) return
    const controller = new AbortController()
    const { signal } = controller
    const path = base + '/' + task.id
    async function follow() {
      const response = await request(path + '/events', { signal })
      const reader = response.body?.pipeThrough(new TextDecoderStream()).getReader()
      let buffer = ''
      if (reader) {
        while (!signal.aborted) {
          const { done, value } = await reader.read()
          if (done) break
          buffer += value
          const lines = buffer.split('\n')
          buffer = lines.pop()!
          for (const line of lines)
            if (line.trim()) {
              const next = JSON.parse(line) as Task
              setTask((current) =>
                current?.id === next.id && next.activity.length >= current.activity.length
                  ? next
                  : current,
              )
            }
        }
      }
      if (!signal.aborted) setTask(await (await request(path, { signal })).json())
    }
    void follow().catch((e) => {
      if (!signal.aborted) setError(message(e))
    })
    return () => controller.abort()
  }, [streaming, base, task?.id])

  useEffect(() => {
    if (task && !streaming) void load().catch((e) => setError(message(e)))
  }, [task, load, streaming])

  async function run(fn: () => Promise<void>) {
    setBusy(true)
    setError('')
    setConfirm(false)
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
    setConfirm(false)
    if (!id) {
      setTask(undefined)
      setPrompt('')
      return
    }
    void run(async () => setTask(await (await request(base + '/' + id)).json()))
  }
  async function send(body: NewTask) {
    await run(async () => {
      const result = await request(base, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify(body),
      })
      setTask(await result.json())
      setPrompt('')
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
  const enabled = overview?.modes.find((m) => m.mode === mode)?.available
  const waiting = task?.state === 'awaiting_approval'
  const agent = intent === 'agent'
  const sample = agent ? t.example : filePath ? t.summary : t.overview
  const missing = agent && !filePath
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
                {item.prompt.slice(0, 56)}
              </option>
            ))}
          </select>
        </div>
        {overview && (
          <div className="di-meta">
            <span className="di-badge">{t.providers[overview.provider]}</span>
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
                      onClick={() =>
                        agent
                          ? setPrompt(sample)
                          : void send({ intent, mode, prompt: sample, file: filePath ?? undefined })
                      }
                      disabled={busy || !enabled}
                    >
                      {sample}
                    </button>
                  )}
                </div>
              )}
            </div>
            {task && (
              <div className="di-actions">
                {waiting && (
                  <>
                    <button disabled={busy} onClick={() => action('cancel')}>
                      {t.reject}
                    </button>
                    <button
                      className="di-primary"
                      disabled={busy || !task.diff}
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
                  (confirm ? (
                    <>
                      <span>{t.confirm}</span>
                      <button disabled={busy} onClick={() => setConfirm(false)}>
                        {t.no}
                      </button>
                      <button disabled={busy} onClick={() => action('restore')}>
                        {t.yes}
                      </button>
                    </>
                  ) : (
                    <button disabled={busy} onClick={() => setConfirm(true)}>
                      {t.restore}
                    </button>
                  ))}
                {(task.state === 'failed' || task.state === 'cancelled') && (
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
                {!streaming && !waiting && (
                  <button disabled={busy} onClick={() => open('')}>
                    {t.newTask}
                  </button>
                )}
              </div>
            )}
            {!waiting && !streaming && (
              <form
                onSubmit={(event) => {
                  event.preventDefault()
                  if (!busy && enabled && !missing && prompt.trim())
                    void send({ intent, mode, prompt, file: filePath ?? undefined })
                }}
              >
                <div className="di-tools">
                  <div className="di-segment">
                    {(['chat', 'agent'] as const).map((v) => (
                      <button
                        type="button"
                        key={v}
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
                  <span className="di-file" dir="ltr">
                    {t.context} · {filePath || t.root}
                  </span>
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
                <small>{t.privacy}</small>
              </form>
            )}
          </>
        )}
      </div>
    </section>
  )
}
