import { lazy, Suspense, useState, useCallback, useEffect, useRef, type TouchEvent } from 'react'
import {
  ChevronDown,
  Download,
  FileCode2,
  FilePlus2,
  Files as Folders,
  GitBranch,
  Globe2,
  Maximize2,
  Minimize2,
  PanelLeft,
  Save,
  Search,
  Sparkles,
  SquareTerminal,
  X,
  Check,
} from 'lucide-react'
import {
  api,
  workspacePath,
  haptic,
  getSource,
  list,
  draftKey,
  explain,
  RequestError,
  type Source,
  type FileEntry,
  type Workspace,
  type Auth,
} from './api'
import { Dialog, ErrorText, IconButton, FileIcon, Loading, Status, TemplateIcon } from './ui'
import { t } from './i18n'
import { Files, Palette } from './Files'
import { editorCopy as copy } from './editorCopy'
import { dirty, reconcile, supportedText, type Tab } from './editorState'
import { Review } from './Review'
const Code = lazy(() => import('./Code'))
const Terminal = lazy(() => import('./Terminal'))
const Git = lazy(() => import('./Git'))
const Preview = lazy(() => import('./Preview'))
const Intelligence = lazy(() =>
  import('@devora/intelligence-ui').then((m) => ({ default: m.Intelligence })),
)
const tools = {
  files: Folders,
  editor: FileCode2,
  terminal: SquareTerminal,
  preview: Globe2,
  git: GitBranch,
  ai: Sparkles,
}
type Tool = keyof typeof tools
type Props = {
  workspace: Workspace
  spaces: Workspace[]
  auth: Auth
  open: (w: Workspace) => void
  back: () => void
  agent: boolean
}
type Restore = { tabs: Tab[]; recent: string[]; active: string }
function recover(key: string): Restore {
  try {
    const data = JSON.parse(sessionStorage.getItem(key) ?? 'null')
    if (data && Array.isArray(data.tabs) && Array.isArray(data.recent)) return data
  } catch {
    /* Storage can be disabled. */
  }
  return { tabs: [], recent: [], active: '' }
}
const basename = (p: string) => p.split('/').at(-1)
const contains = (parent: string, path: string) => path === parent || path.startsWith(parent + '/')
export default function Studio({ workspace, spaces, auth, back, open, agent }: Props) {
  const id = workspace.id
  const storage = auth.runtime === 'storage'
  const key = draftKey(auth, id)
  const [restored] = useState(() => recover(key))
  const [tabs, setTabs] = useState<Tab[]>(restored.tabs)
  const [recent, setRecent] = useState<string[]>(restored.recent)
  const [active, setActive] = useState(restored.tabs[0]?.path ?? '')
  const [tool, setTool] = useState<Tool>(agent ? 'ai' : 'editor')
  const [tree, setTree] = useState(true)
  const [root, setRoot] = useState<FileEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [review, setReview] = useState(false)
  const [lost, setLost] = useState(false)
  const [jump, setJump] = useState<{ path: string; line: number; query: string }>()
  const [refresh, setRefresh] = useState(0)
  const [fullscreen, setFullscreen] = useState(false)
  const [palette, setPalette] = useState(false)
  const [newFile, setNew] = useState(false)
  const [switcher, setSwitcher] = useState(false)
  const [panelWidth, setWidth] = useState(246)
  const current = tabs.find((f) => f.path === active)
  const initialized = useRef(false)
  const persistRef = useRef<() => boolean>(() => true)
  const lastEditing = useRef(Date.now())
  const sequence = useRef(0)
  const touch = useRef<number | undefined>(undefined)
  const tabBar = useRef<HTMLDivElement>(null)
  const latest = useRef(tabs)
  latest.current = tabs
  const select = (path: string, match?: { line: number; query: string }) => {
    setJump(match ? { path, ...match } : undefined)
    setActive(path)
    setRecent((old) => [path, ...old.filter((p) => p !== path)].slice(0, 8))
  }
  const navigate = (next: Tool) => {
    setError('')
    setTool(next)
    setFullscreen(false)
    if (next === 'files') setTree(true)
  }
  const openFile = useCallback(
    async (path: string, silent = false, match?: { line: number; query: string }) => {
      const request = ++sequence.current
      if (!silent) navigate('editor')
      if (latest.current.some((f) => f.path === path)) {
        select(path, match)
        setLoading(false)
        return
      }
      if (latest.current.length >= 8) {
        setError(t.tooMany)
        setLoading(false)
        return
      }
      setLoading(true)
      try {
        const f = await getSource(id, path)
        if (sequence.current !== request) return
        if (!supportedText(f.content) || f.path !== path || !f.revision)
          throw new Error(t.unsupported)
        setTabs((old) => [
          ...old.filter((tab) => tab.path !== path),
          { ...f, value: f.content, generation: 0 },
        ])
        select(path, match)
      } catch (e) {
        if (sequence.current === request) setError(explain(e))
      } finally {
        if (sequence.current === request) setLoading(false)
      }
    },
    [id],
  )
  useEffect(() => {
    let alive = true
    async function init() {
      try {
        const entries = await list(id)
        if (!alive) return
        setRoot(entries)
        if (!initialized.current) {
          initialized.current = true
          const names = entries.filter((e) => e.kind === 'file').map((e) => e.path)
          const path =
            restored.active ||
            restored.tabs[0]?.path ||
            ['index.html', 'index.ts', 'index.js', 'main.py', 'main.go', 'README.md'].find((p) =>
              names.includes(p),
            ) ||
            names[0]
          if (path && !sequence.current) await openFile(path, true)
          else {
            setLoading(false)
            if (!path && !agent) setTool('files')
          }
        }
      } catch (e) {
        if (alive) {
          setError(explain(e))
          setLoading(false)
        }
      }
    }
    void init()
    return () => {
      alive = false
    }
  }, [id, refresh, restored, openFile, agent])
  useEffect(() => {
    const el = tabBar.current?.querySelector('[aria-current=true]')
    el?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
  }, [active, tool])
  persistRef.current = () => {
    if (!initialized.current) return true
    try {
      sessionStorage.setItem(key, JSON.stringify({ tabs: tabs.filter(dirty), recent, active }))
      setLost(false)
      return true
    } catch {
      setLost(true)
      return false
    }
  }
  useEffect(() => {
    const timer = setTimeout(() => persistRef.current(), 280)
    return () => clearTimeout(timer)
  }, [tabs, key, recent, active, loading])
  useEffect(() => {
    const persist = () => persistRef.current()
    function before(e: BeforeUnloadEvent) {
      persist()
      if (latest.current.some(dirty)) {
        e.preventDefault()
        e.returnValue = true
      }
    }
    function mark() {
      lastEditing.current = Date.now()
    }
    window.addEventListener('keydown', mark)
    window.addEventListener('pointerdown', mark)
    window.addEventListener('beforeunload', before)
    window.addEventListener('pagehide', persist)
    document.addEventListener('visibilitychange', persist)
    return () => {
      persist()
      window.removeEventListener('keydown', mark)
      window.removeEventListener('pointerdown', mark)
      window.removeEventListener('beforeunload', before)
      window.removeEventListener('pagehide', persist)
      document.removeEventListener('visibilitychange', persist)
    }
  }, [])
  const sync = useCallback(
    async (path: string, force = false) => {
      const previous = latest.current.find((f) => f.path === path)
      if (!previous) return
      try {
        const remote = await getSource(id, path)
        if (!supportedText(remote.content) || remote.path !== path || !remote.revision)
          throw new Error(t.unsupported)
        setTabs((old) => old.map((file) => reconcile(file, previous, remote, force)))
      } catch (e) {
        if (e instanceof RequestError && e.status === 404 && dirty(previous)) {
          setTabs((old) =>
            old.map((file) =>
              file.path === path && file.revision === previous.revision && dirty(file)
                ? { ...file, conflict: true }
                : file,
            ),
          )
        } else setError(explain(e))
      }
    },
    [id],
  )
  useEffect(() => {
    if (!active || saving || current?.conflict) return
    const check = () => {
      if (!document.hidden && navigator.onLine && Date.now() - lastEditing.current < 120000)
        void sync(active)
    }
    check()
    const interval = setInterval(check, 15000)
    document.addEventListener('visibilitychange', check)
    window.addEventListener('online', check)
    return () => {
      clearInterval(interval)
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('online', check)
    }
  }, [id, active, sync, saving, current?.conflict])
  const save = useCallback(async () => {
    if (!current || saving || !dirty(current) || current.conflict) return
    if (!supportedText(current.value)) return setError(t.unsupported)
    setSaving(true)
    setError('')
    try {
      const { path, value: content, revision } = current
      const data = await api<{ revision: string }>(workspacePath(id) + '/files', {
        method: 'PUT',
        csrf: auth.csrf,
        body: { path, content, revision },
      })
      setTabs((old) =>
        old.map((f) =>
          f.path === path && f.revision === revision
            ? { ...f, content, revision: data.revision, conflict: false }
            : f,
        ),
      )
      haptic('success')
    } catch (e) {
      haptic('error')
      if (e instanceof RequestError && [404, 409].includes(e.status))
        setTabs((old) =>
          old.map((f) =>
            f.path === current.path && f.revision === current.revision
              ? { ...f, conflict: true }
              : f,
          ),
        )
      else setError(explain(e))
    } finally {
      setSaving(false)
    }
  }, [auth.csrf, id, current, saving])
  function canLeave() {
    return persistRef.current() || !tabs.some(dirty) || confirm(copy.leave)
  }
  function resolve(source: Source, value: string) {
    if (!current) return
    setTabs((old) =>
      old.map((tab) =>
        tab.path === current.path ? { ...source, value, generation: tab.generation + 1 } : tab,
      ),
    )
    if (source.path !== current.path) {
      changed()
      select(source.path)
    }
    setReview(false)
  }
  function closeTab(tab: Tab) {
    if (saving || (dirty(tab) && !confirm(t.revert))) return
    const next = tabs.filter((f) => f.path !== tab.path)
    setTabs(next)
    if (active === tab.path) setActive(next.at(-1)?.path ?? '')
  }
  function changed(path?: string) {
    if (path) {
      const next = tabs.filter((f) => !contains(path, f.path) || dirty(f))
      setTabs(next)
      setRecent((old) => old.filter((p) => !contains(path, p)))
      if (contains(path, active)) setActive(next.at(-1)?.path ?? '')
    }
    setRefresh((n) => n + 1)
  }
  function add() {
    navigate('files')
    setNew(true)
  }
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (document.querySelector('dialog[open]')) return
      if (e.key === 'Escape' && fullscreen) setFullscreen(false)
      if (!(e.metaKey || e.ctrlKey)) return
      if (['p', 'k'].includes(e.key.toLowerCase())) {
        e.preventDefault()
        setPalette(true)
      }
      if (!e.defaultPrevented && e.key.toLowerCase() === 's' && tool === 'editor') {
        e.preventDefault()
        void save()
      }
      if (e.key === '`') {
        e.preventDefault()
        navigate('terminal')
      }
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [save, fullscreen, tool])
  function swipe(e: TouchEvent) {
    if (typeof touch.current !== 'number') return
    const dx = e.changedTouches[0].clientX - touch.current
    const i = tabs.findIndex((f) => f.path === active)
    const next = tabs[i + (dx < 0 ? 1 : -1)]
    if (Math.abs(dx) > 60 && next) select(next.path)
  }
  const editor = tool === 'editor' || tool === 'files'
  const available = storage ? (
    <div className="empty">
      <SquareTerminal />
      <p>{t.unavailableRuntime}</p>
    </div>
  ) : null
  return (
    <main className={'studio tool-' + tool + (fullscreen ? ' fullscreen' : '')}>
      <header className="top row">
        {!fullscreen && (
          <>
            <button
              className="home-button"
              aria-label={t.back}
              onClick={() => {
                if (canLeave()) back()
              }}
            >
              <img alt="" src="/devora.svg" width={29} />
            </button>
            <button
              className="workspace-switch"
              aria-label={workspace.name + ' · ' + t.workspaceSwitch}
              aria-haspopup="dialog"
              aria-expanded={switcher}
              onClick={() => setSwitcher(true)}
            >
              <span className="truncate">{workspace.name}</span>
              <ChevronDown />
            </button>
            <span className="wide">
              <Status state={workspace.state} />
            </span>
            <IconButton icon={Search} label={t.palette} onClick={() => setPalette(true)} />
          </>
        )}
        {editor && current && (
          <button
            className="save"
            disabled={!dirty(current) || saving || current.conflict}
            onClick={save}
            aria-label={saving ? t.saving : dirty(current) ? t.saveFile : t.saved}
          >
            {dirty(current) ? <Save /> : <Check />}
            <span>{saving ? t.saving : dirty(current) ? t.save : t.saved}</span>
          </button>
        )}
        <IconButton
          icon={fullscreen ? Minimize2 : Maximize2}
          label={fullscreen ? t.restore : t.fullscreen}
          onClick={() => {
            if (tool === 'files') setTool('editor')
            setFullscreen(!fullscreen)
          }}
        />
      </header>
      {lost && tabs.some(dirty) && (
        <div className="workspace-error row">
          <ErrorText message={copy.keepOpen} />
          {current && dirty(current) && (
            <IconButton
              icon={Download}
              label={copy.download}
              onClick={() => {
                const url = URL.createObjectURL(new Blob([current.value], { type: 'text/plain' }))
                const a = document.createElement('a')
                a.href = url
                a.download = basename(current.path) + '.draft.txt'
                a.click()
                setTimeout(() => URL.revokeObjectURL(url), 5000)
              }}
            />
          )}
        </div>
      )}
      {error && (
        <div className="workspace-error row">
          <ErrorText message={error} />
          <IconButton icon={X} label={t.close} onClick={() => setError('')} />
        </div>
      )}
      <div className="workbody">
        {!fullscreen && (
          <nav aria-label={workspace.name}>
            {(Object.keys(tools) as Tool[]).map((name) => {
              const Icon = tools[name]
              return (
                <button
                  key={name}
                  title={t[name]}
                  aria-label={t[name]}
                  aria-current={tool === name ? 'page' : undefined}
                  onClick={() => navigate(name)}
                >
                  <Icon />
                  <span>{t[name]}</span>
                </button>
              )
            })}
          </nav>
        )}
        <div className="workpanes">
          {!fullscreen && (
            <aside hidden={!editor || !tree} className="explorer" style={{ width: panelWidth }}>
              <Files
                {...{
                  id,
                  csrf: auth.csrf,
                  active,
                  open: openFile,
                  refresh,
                  changed,
                  root,
                  newFile,
                  finish: () => setNew(false),
                  report: setError,
                  openRevision: (path) => tabs.find((f) => f.path === path)?.revision,
                  dirty: (p) => tabs.some((f) => contains(p, f.path) && dirty(f)),
                }}
              />
              <div
                className="divider"
                tabIndex={0}
                role="separator"
                aria-label={t.resize}
                aria-valuemin={200}
                aria-valuemax={440}
                aria-valuenow={panelWidth}
                aria-orientation="vertical"
                onKeyDown={(e) => {
                  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
                    setWidth(
                      Math.min(440, Math.max(200, panelWidth + (e.key === 'ArrowLeft' ? -10 : 10))),
                    )
                }}
                onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
                onPointerMove={(e) => {
                  if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                    const r = e.currentTarget.parentElement!.getBoundingClientRect()
                    setWidth(
                      Math.min(
                        440,
                        Math.max(
                          200,
                          document.dir === 'rtl' ? r.right - e.clientX : e.clientX - r.left,
                        ),
                      ),
                    )
                  }
                }}
              />
            </aside>
          )}
          <section hidden={!editor} className="edit-pane">
            <div
              className="tabs row"
              onTouchStart={(e) => {
                touch.current = e.touches[0].clientX
              }}
              onTouchEnd={swipe}
            >
              {!fullscreen && (
                <IconButton
                  className="wide"
                  icon={PanelLeft}
                  label={t.explorer}
                  onClick={() => {
                    setTree(!tree)
                    setTool('editor')
                  }}
                />
              )}
              <div className="tab-list row" ref={tabBar}>
                {tabs.map((tab) => (
                  <div
                    key={tab.path}
                    className="tab row"
                    aria-current={active === tab.path || undefined}
                  >
                    <button title={tab.path} onClick={() => select(tab.path)}>
                      <FileIcon path={tab.path} />
                      <span className="truncate">{basename(tab.path)}</span>
                      {dirty(tab) && <i className="unsaved" aria-label={t.dirty} />}
                    </button>
                    <IconButton
                      label={t.closeFile + ' · ' + tab.path}
                      icon={X}
                      onClick={() => closeTab(tab)}
                    />
                  </div>
                ))}
              </div>
              {!fullscreen && <IconButton icon={FilePlus2} label={t.createTab} onClick={add} />}
            </div>
            {current?.conflict && (
              <div className="conflict row">
                <p role="alert">{copy.conflict}</p>
                <button className="primary" onClick={() => setReview(true)}>
                  {copy.review}
                </button>
                <button
                  className="secondary"
                  onClick={() => {
                    if (confirm(t.revert)) void sync(current.path, true)
                  }}
                >
                  {t.reloadFile}
                </button>
              </div>
            )}
            {loading && !current ? (
              <Loading />
            ) : current ? (
              <Suspense fallback={<Loading />}>
                {tabs.map((f) => (
                  <Code
                    key={f.path}
                    file={f}
                    lspWorkspace={auth.lsp && !storage ? id : undefined}
                    hidden={f.path !== current.path}
                    jump={jump?.path === f.path ? jump : undefined}
                    edit={(value) =>
                      setTabs((old) =>
                        old.map((tab) => (tab.path === f.path ? { ...tab, value } : tab)),
                      )
                    }
                    save={save}
                    report={setError}
                  />
                ))}
              </Suspense>
            ) : (
              <div className="empty">
                <FileCode2 />
                <p>{t.noEditor}</p>
                <button className="primary" onClick={add}>
                  <FilePlus2 />
                  {t.addFile}
                </button>
                {recent.length > 0 && (
                  <>
                    <h3>{t.recentFiles}</h3>
                    {recent.map((path) => (
                      <button key={path} onClick={() => openFile(path)}>
                        <FileIcon path={path} />
                        <span className="truncate">{path}</span>
                      </button>
                    ))}
                  </>
                )}
              </div>
            )}
          </section>
          {!editor && (
            <div className="tool-pane">
              <Suspense fallback={<Loading />}>
                {tool === 'ai' && auth.demo && (
                  <div className="empty">
                    <Sparkles />
                    <p>{t.demoAI}</p>
                  </div>
                )}
                {tool === 'ai' && !auth.demo && (
                  <Intelligence
                    workspaceId={id}
                    csrf={auth.csrf}
                    filePath={active || null}
                    onFileChanged={(path) => {
                      changed()
                      void sync(path)
                    }}
                  />
                )}
                {tool === 'terminal' && (available ?? <Terminal id={id} storageKey={key} />)}
                {tool === 'git' &&
                  (available ?? (
                    <Git
                      repository={workspace.repository}
                      id={id}
                      csrf={auth.csrf}
                      hasDraft={tabs.some(dirty)}
                      changed={() => {
                        changed()
                        tabs.forEach((f) => void sync(f.path))
                      }}
                    />
                  ))}
                {tool === 'preview' && (
                  <Preview
                    id={id}
                    csrf={auth.csrf}
                    storage={storage}
                    enabled={auth.preview}
                    previewPort={auth.previewPort}
                  />
                )}
              </Suspense>
            </div>
          )}
        </div>
      </div>
      {review && current?.conflict && (
        <Review
          id={id}
          csrf={auth.csrf}
          draft={current}
          paths={tabs.map((tab) => tab.path)}
          resolve={resolve}
          close={() => setReview(false)}
        />
      )}
      {switcher && (
        <Dialog title={t.workspaceSwitch} onClose={() => setSwitcher(false)}>
          <div className="stack">
            {spaces
              .filter((w) => w.state === 'running')
              .map((w) => (
                <button
                  key={w.id}
                  onClick={() => {
                    if (!canLeave()) return
                    setSwitcher(false)
                    open(w)
                  }}
                >
                  <TemplateIcon kind={w.template} />
                  <span className="truncate">{w.name}</span>
                  {w.id === id && <Check />}
                </button>
              ))}
            <button
              className="secondary"
              onClick={() => {
                if (canLeave()) location.hash = 'workspaces'
              }}
            >
              {t.all}
            </button>
          </div>
        </Dialog>
      )}
      {palette && (
        <Palette
          id={id}
          open={(path, match) => openFile(path, false, match)}
          close={() => setPalette(false)}
          commands={{
            [t.addFile]: add,
            [t.saveFile]: save,
            ...Object.fromEntries(
              (Object.keys(tools) as Tool[]).map((name) => [t[name], () => navigate(name)]),
            ),
          }}
        />
      )}
    </main>
  )
}
