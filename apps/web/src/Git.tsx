import { useCallback, useState, useEffect } from 'react'
import { GitBranch, RefreshCw, History, Plus, Minus, GitCommitHorizontal } from 'lucide-react'
import { t } from './i18n'
import { api, workspacePath, explain } from './api'
import { IconButton, ErrorText } from './ui'
type Command = {
  action: string
  path?: string
  message?: string
  branch?: string
  staged?: boolean
}

export default function Git({
  id,
  csrf,
  changed,
  hasDraft,
  repository,
}: {
  id: string
  csrf: string
  changed: () => void
  hasDraft: boolean
  repository: string | null
}) {
  const [status, setStatus] = useState('')
  const [branches, setBranches] = useState<string[]>([])
  const [error, setError] = useState('')
  const [output, setOutput] = useState('')
  const [busy, setBusy] = useState(false)
  const [name, setName] = useState('')
  const [message, setMessage] = useState('')
  const git = useCallback(
    async (body: Command) =>
      (await api<{ output: string }>(workspacePath(id) + '/git', { csrf, body })).output,
    [id, csrf],
  )
  const refresh = useCallback(async () => {
    const state = await git({ action: 'status' })
    setStatus(state)
    setBranches(
      (await git({ action: 'branches' }))
        .split('\n')
        .map((s) => s.slice(2).trim())
        .filter(Boolean),
    )
  }, [git])
  useEffect(() => {
    setBusy(true)
    void refresh()
      .catch((e) => setError(explain(e)))
      .finally(() => setBusy(false))
  }, [refresh])
  async function run(cmd?: Command) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      if (cmd) {
        if (['pull', 'switch', 'branch'].includes(cmd.action) && hasDraft)
          throw new Error(t.confirmSwitch)
        if (cmd.action === 'push' && !confirm(t.pushNote)) return
        const out = await git(cmd)
        setOutput(out || (cmd.action === 'diff' ? t.noDiff : ''))
        if (cmd.action === 'commit') setMessage('')
        if (cmd.action === 'branch') setName('')
        if (['pull', 'switch', 'branch'].includes(cmd.action)) changed()
      }
      await refresh()
    } catch (e) {
      setError(explain(e))
    } finally {
      setBusy(false)
    }
  }
  const [branch, ...lines] = status.split('\n')
  const active = branch.slice(3).split('...')[0]
  const changes = lines
    .filter(Boolean)
    .map((line) => ({ path: line.slice(3).split(' -> ').at(-1)!, code: line.slice(0, 2) }))
  return (
    <section className="git-pane stack">
      <header className="row">
        <GitBranch />
        <h2>{t.git}</h2>
        <IconButton icon={RefreshCw} label={t.refresh} disabled={busy} onClick={() => run()} />
        <IconButton
          icon={History}
          label={t.history}
          disabled={busy}
          onClick={() => run({ action: 'log' })}
        />
      </header>
      <ErrorText message={error} />
      {!status && error && (
        <button disabled={busy} onClick={() => run({ action: 'init' })}>
          {t.init}
        </button>
      )}
      {busy && <p role="status">{t.loading}</p>}
      {status && (
        <>
          <label>
            {t.activeBranch}
            <select
              disabled={busy}
              value={active}
              onChange={(e) => run({ action: 'switch', branch: e.target.value })}
            >
              {[...new Set([active, ...branches])].map((b) => (
                <option key={b}>{b}</option>
              ))}
            </select>
          </label>
          <form
            className="inline-form"
            onSubmit={(e) => {
              e.preventDefault()
              void run({ action: 'branch', branch: name })
            }}
          >
            <input
              required
              autoCapitalize="none"
              aria-label={t.newBranch}
              placeholder={t.newBranch}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <button className="secondary" disabled={busy}>
              <Plus />
              {t.newBranch}
            </button>
          </form>
          {repository && (
            <div className="row">
              {(['fetch', 'pull', 'push'] as const).map((action) => (
                <button
                  key={action}
                  className="secondary"
                  disabled={busy}
                  onClick={() => run({ action, branch: active })}
                >
                  {t[action]}
                </button>
              ))}
            </div>
          )}
          <h3>{t.changes}</h3>
          {!changes.length && <p>{t.noChanges}</p>}
          {changes.map(({ path, code }) => (
            <div key={path} className="row git-change">
              <code>{code}</code>
              <button
                disabled={busy}
                onClick={() => run({ action: 'diff', path, staged: code[1] === ' ' })}
              >
                <span className="truncate">{path}</span>
              </button>
              {code[0] !== ' ' && code[0] !== '?' && (
                <IconButton
                  icon={Minus}
                  label={t.unstage + ' ' + path}
                  onClick={() => run({ action: 'unstage', path })}
                  disabled={busy}
                />
              )}
              {code[1] !== ' ' && (
                <IconButton
                  icon={Plus}
                  label={t.stage + ' ' + path}
                  onClick={() => run({ action: 'stage', path })}
                  disabled={busy}
                />
              )}
            </div>
          ))}
          <div className="row">
            <button disabled={busy} onClick={() => run({ action: 'diff' })}>
              {t.unstaged}
            </button>
            <button disabled={busy} onClick={() => run({ action: 'diff', staged: true })}>
              {t.staged}
            </button>
          </div>
          <form
            className="inline-form"
            onSubmit={(e) => {
              e.preventDefault()
              void run({ action: 'commit', message })
            }}
          >
            <input
              required
              aria-label={t.message}
              placeholder={t.message}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
            />
            <button className="primary" disabled={busy}>
              <GitCommitHorizontal />
              {t.commit}
            </button>
          </form>
        </>
      )}
      {output && (
        <pre dir="ltr">
          {output.split('\n').map((line, i) => (
            <span
              key={i}
              className={line.startsWith('+') ? 'added' : line.startsWith('-') ? 'removed' : ''}
            >
              {line + '\n'}
            </span>
          ))}
        </pre>
      )}
    </section>
  )
}
