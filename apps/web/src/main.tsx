import { lazy, Suspense, useState, useEffect, useCallback } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ArrowRight,
  ArrowUpRight,
  Box,
  Boxes,
  ChevronRight,
  Code2,
  Ellipsis,
  Globe2,
  Home,
  LogOut,
  Moon,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Search,
  Server,
  Settings2,
  Sparkles,
  Square,
  Sun,
  Trash2,
  UserRound,
  WifiOff,
} from 'lucide-react'
import {
  haptic,
  api,
  base,
  clearData,
  date,
  draftKey,
  explain,
  workspacePath,
  type Session,
  type Workspace,
  type Auth,
} from './api'
import { t, locale } from './i18n'
import { Brand, Dialog, ErrorText, IconButton, Loading, Select, Status, TemplateIcon } from './ui'
import { Art } from './Art'
import '@fontsource-variable/inter'
import '@fontsource-variable/jetbrains-mono'
import '../../../packages/design-tokens/studio.css'
import './studio.css'
import './ide.css'

const GitHub = lazy(() => import('./GitHub'))
const Studio = lazy(() => import('./Studio'))
const Usage = lazy(() => import('./Usage'))
const Admin = lazy(() => import('./Admin'))
const root = document.documentElement
root.lang = locale.language
root.dir = locale.direction
const home = 'home'
function navigate(route: string) {
  location.hash = route
}
function App() {
  const [session, setSession] = useState<Session>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [online, setOnline] = useState(navigator.onLine)
  const [route, setRoute] = useState(() => location.hash.slice(1) || home)
  const load = useCallback(async () => {
    setError('')
    try {
      setSession(await api<Session>('/session'))
    } catch (e) {
      setError(explain(e))
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load])
  useEffect(() => {
    const sync = () => setRoute(location.hash.slice(1) || home)
    const offline = () => setOnline(navigator.onLine)
    const expire = () => {
      setSession(undefined)
      void load()
    }
    const resize = () =>
      root.style.setProperty(
        '--height',
        (window.visualViewport?.height ?? window.innerHeight) + 'px',
      )
    resize()
    window.addEventListener('hashchange', sync)
    window.addEventListener('offline', offline)
    window.addEventListener('online', offline)
    window.addEventListener('devora:expired', expire)
    window.visualViewport?.addEventListener('resize', resize)
    return () => {
      window.removeEventListener('hashchange', sync)
      window.removeEventListener('offline', offline)
      window.removeEventListener('online', offline)
      window.removeEventListener('devora:expired', expire)
      window.visualViewport?.removeEventListener('resize', resize)
    }
  }, [load])
  const [isLight, setLight] = useState(false)
  useEffect(() => {
    root.dataset.theme = session?.user?.theme ?? (isLight ? 'light' : 'dark')
  }, [session, isLight])
  async function login() {
    setBusy(true)
    setError('')
    try {
      await api('/auth/local', { method: 'POST' })
      await load()
    } catch (e) {
      setError(explain(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="app">
      {!online && (
        <div className="offline row" role="status">
          <WifiOff />
          {t.offline}
        </div>
      )}
      {!session ? (
        error ? (
          <div className="center">
            <ErrorText message={error} />
            <button onClick={load}>{t.retry}</button>
          </div>
        ) : (
          <Loading />
        )
      ) : session.user ? (
        <Shell key={session.user.id} auth={session as Auth} reload={load} route={route} />
      ) : (
        <div className="landing">
          <header className="row between">
            <Brand />
            <div className="row">
              {session.local && (
                <span className="runtime">
                  <Server />
                  {t.local}
                </span>
              )}
              <IconButton
                label={t.theme}
                icon={isLight ? Moon : Sun}
                onClick={() => setLight(!isLight)}
              />
            </div>
          </header>
          <main>
            <div className="entry">
              <h1>
                {t.develop}
                <br />
                <span>{t.anywhere}</span>
              </h1>
              <p>{t.description}</p>
              <div className="stack">
                {session.github && (
                  <a className="primary" href={base + '/auth/github'}>
                    {t.github}
                    <ArrowUpRight />
                  </a>
                )}
                {session.local && (
                  <button
                    className={session.github ? 'secondary' : 'primary'}
                    disabled={busy}
                    onClick={login}
                  >
                    {busy ? t.loading : t.enter}
                    <ArrowRight />
                  </button>
                )}
                {session.local && <small>{t.localNote}</small>}
                <ErrorText message={!session.local && !session.github ? t.unavailable : error} />
              </div>
            </div>
            <Art />
          </main>
        </div>
      )}
    </div>
  )
}

const sections = {
  home: Home,
  workspaces: Boxes,
  editor: Code2,
  agent: Sparkles,
  account: UserRound,
}
type Action = 'start' | 'stop' | 'suspend' | 'resume' | 'restart' | 'delete'
type Template = Workspace['template']
const running = (w: Workspace) => w.state === 'running'
const canStart = (w: Workspace) => ['suspended', 'failed', 'stopped'].includes(w.state)
const initialTemplates: Template[] = ['static', 'typescript', 'python', 'blank']
function Shell({
  auth,
  reload,
  route,
}: {
  auth: Auth
  reload: () => Promise<void>
  route: string
}) {
  const [spaces, setSpaces] = useState<Workspace[]>([])
  const [loading, setLoading] = useState(true)
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')
  const [newTemplate, setNew] = useState<Template>()
  const [action, setAction] = useState<Workspace>()
  const [deleting, setDeleting] = useState(false)
  const [busy, setBusy] = useState(false)
  const [target, setTarget] = useState('')
  const [confirm, setConfirm] = useState('')
  const [section, id] = route.split('/')
  const getSpaces = useCallback(async () => {
    try {
      const { workspaces } = await api<{ workspaces: Workspace[] }>('/workspaces')
      setSpaces(workspaces)
    } catch (e) {
      setError(explain(e))
    } finally {
      setLoading(false)
    }
  }, [])
  useEffect(() => {
    void getSpaces()
    const timer = setInterval(
      () => {
        if (!document.hidden) void getSpaces()
      },
      target ? 1200 : 8000,
    )
    return () => clearInterval(timer)
  }, [getSpaces, target])
  const current = spaces.find((w) => w.id === id)
  const open = useCallback(
    (w: Workspace, agent = false) => {
      haptic('selection')
      sessionStorage.setItem('devora:' + auth.user.id + ':recent', w.id)
      navigate((agent ? 'agent/' : 'editor/') + w.id)
    },
    [auth],
  )
  useEffect(() => {
    if (!target) return
    const w = spaces.find((s) => s.id === target)
    if (w && running(w)) {
      setTarget('')
      open(w)
    } else if (w?.state === 'failed') {
      setTarget('')
      setError(w.error || t.notRunning)
    }
  }, [target, spaces, open])
  const back = () => navigate(home)
  const update = async (data: { theme?: string; name?: string }) => {
    await api('/session', { method: 'PATCH', csrf: auth.csrf, body: data })
    await reload()
  }
  const theme = () =>
    void update({ theme: auth.user.theme === 'dark' ? 'light' : 'dark' }).catch((e) =>
      setError(explain(e)),
    )
  const close = () => {
    if (!busy) {
      setAction(undefined)
      setDeleting(false)
      setConfirm('')
      setError('')
    }
  }
  async function operate(w: Workspace, verb: Action) {
    setBusy(true)
    setError('')
    try {
      if (verb === 'delete') {
        await api(workspacePath(w.id), {
          method: 'DELETE',
          csrf: auth.csrf,
          body: { name: confirm },
        })
        sessionStorage.removeItem(draftKey(auth, w.id))
      } else {
        await api(workspacePath(w.id) + '/' + verb, { method: 'POST', csrf: auth.csrf })
        if (['start', 'resume', 'restart'].includes(verb)) setTarget(w.id)
      }
      setAction(undefined)
      setDeleting(false)
      setConfirm('')
      await getSpaces()
    } catch (e) {
      setError(explain(e))
    } finally {
      setBusy(false)
    }
  }
  if (loading) return <Loading />
  const launch = (w: Workspace) =>
    running(w)
      ? open(w, section === 'agent')
      : canStart(w)
        ? void operate(w, w.state === 'suspended' ? 'resume' : 'start')
        : setAction(w)
  if (id && current && running(current))
    return (
      <Suspense fallback={<Loading />}>
        <Studio
          key={current.id}
          workspace={current}
          auth={auth}
          spaces={spaces}
          open={open}
          back={back}
          agent={section === 'agent'}
        />
      </Suspense>
    )
  const active = section === 'home' || !Object.hasOwn(sections, section) ? 'home' : section
  const isHome = active === 'home'
  const recent =
    spaces.find(
      (w) => running(w) && w.id === sessionStorage.getItem('devora:' + auth.user.id + ':recent'),
    ) ?? spaces.find(running)
  const visible = isHome
    ? spaces.slice(0, 4)
    : spaces.filter((w) => w.name.toLowerCase().includes(query.toLowerCase()))
  const nav = (s: keyof typeof sections) => {
    setTarget('')
    if ((s === 'editor' || s === 'agent') && recent) open(recent, s === 'agent')
    else navigate(s)
    setQuery('')
    setError('')
  }
  return (
    <div className="shell">
      <aside className="rail">
        <button className="brand-link" onClick={back}>
          <Brand />
        </button>
        <nav aria-label={t.name}>
          {(Object.keys(sections) as (keyof typeof sections)[]).map((s) => {
            const Icon = sections[s]
            return (
              <button
                aria-current={active === s ? 'page' : undefined}
                key={s}
                onClick={() => nav(s)}
              >
                <Icon />
                {t[s]}
              </button>
            )
          })}
        </nav>
        <div className="side-recent">
          {spaces.length > 0 && <h3>{t.recent}</h3>}
          {spaces.slice(0, 5).map((w) => (
            <button key={w.id} onClick={() => launch(w)}>
              <TemplateIcon kind={w.template} />
              <span className="truncate">{w.name}</span>
            </button>
          ))}
        </div>
        <button className="profile-link" onClick={() => nav('account')}>
          <span className="avatar">{auth.user.name[0]}</span>
          <span className="truncate">{auth.user.name}</span>
          <Settings2 />
        </button>
      </aside>
      <div className="dashboard">
        <header className="row between">
          <span className="wide section-title">{t[active as keyof typeof sections]}</span>
          <div className="compact">
            <Brand />
          </div>
          <div className="row">
            <span className="runtime" title={auth.runtime === 'storage' ? t.storageNote : t.local}>
              <Server />
              {t[auth.runtime]}
            </span>
            <IconButton
              icon={auth.user.theme === 'dark' ? Sun : Moon}
              label={t.theme}
              onClick={theme}
            />
          </div>
        </header>
        <main>
          {active === 'account' ? (
            <Account auth={auth} update={update} reload={reload} />
          ) : (
            <>
              <div className="heading row between">
                <div>
                  <h1>{isHome ? (spaces.length ? t.recentSpaces : t.welcome) : t.workspaces}</h1>
                  {isHome && !spaces.length && <p>{t.welcomeText}</p>}
                  {['editor', 'agent'].includes(active) && <p>{t.pickWorkspace}</p>}
                </div>
                <button className="primary" onClick={() => setNew('static')}>
                  <Plus />
                  {t.newWorkspace}
                </button>
              </div>
              {!action && <ErrorText message={error} />}
              {!isHome && (
                <label className="search">
                  <Search />
                  <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={t.searchWorkspaces}
                    aria-label={t.searchWorkspaces}
                  />
                </label>
              )}
              {visible.length > 0 ? (
                <section className="spaces">
                  {visible.map((w) => (
                    <article key={w.id}>
                      <button className="space-link" disabled={busy} onClick={() => launch(w)}>
                        <TemplateIcon kind={w.template} />
                        <span className="description">
                          <strong className="truncate">{w.name}</strong>
                          <small className="truncate">
                            {w.repository?.split('/').slice(-2).join('/') ||
                              t.templates[w.template]}{' '}
                            · {t.profiles[w.profile]}
                          </small>
                        </span>
                        <Status state={w.state} />
                        <small className="wide">{date(w.updatedAt)}</small>
                      </button>
                      <IconButton
                        icon={Ellipsis}
                        label={t.actions + ' · ' + w.name}
                        onClick={() => {
                          setAction(w)
                          setError('')
                        }}
                      />
                    </article>
                  ))}
                  {isHome && (
                    <button className="view-all" onClick={() => nav('workspaces')}>
                      {t.viewAll}
                      <ChevronRight />
                    </button>
                  )}
                </section>
              ) : (
                !isHome && (
                  <div className="empty">
                    <Box />
                    <h2>{query ? t.noResults : t.empty}</h2>
                  </div>
                )
              )}
              {isHome && (
                <section className="quick">
                  <h2>{t.quick}</h2>
                  <div>
                    {initialTemplates.map((k) => (
                      <button key={k} onClick={() => setNew(k)}>
                        <TemplateIcon kind={k} />
                        <span>{t.templates[k]}</span>
                        <ArrowUpRight />
                      </button>
                    ))}
                  </div>
                </section>
              )}
              {auth.runtime === 'storage' && (
                <p className="notice">
                  <Server />
                  {t.storageNote}
                </p>
              )}
            </>
          )}
        </main>
      </div>
      {newTemplate && (
        <NewWorkspace
          auth={auth}
          initial={newTemplate}
          close={() => setNew(undefined)}
          created={(w) => {
            setNew(undefined)
            setError('')
            setTarget(w.id)
            setSpaces((old) => [w, ...old.filter((x) => x.id !== w.id)])
            setQuery('')
            navigate('workspaces')
          }}
        />
      )}
      {action && (
        <Dialog title={deleting ? t.confirmDelete : action.name} onClose={close}>
          <div className="stack">
            {deleting ? (
              <>
                <p>
                  {t.confirmDetail} <strong>{action.name}</strong>
                </p>
                <input
                  value={confirm}
                  aria-label={t.workspaceName}
                  onChange={(e) => setConfirm(e.target.value)}
                />
                <button
                  className="danger"
                  disabled={busy || confirm !== action.name}
                  onClick={() => operate(action, 'delete')}
                >
                  <Trash2 />
                  {t.delete}
                </button>
              </>
            ) : (
              <>
                <Status state={action.state} />
                <ErrorText message={action.error ?? ''} />
                {running(action) && (
                  <>
                    <button
                      disabled={busy}
                      onClick={() => {
                        close()
                        open(action)
                      }}
                    >
                      <Code2 />
                      {t.open}
                    </button>
                    <button disabled={busy} onClick={() => operate(action, 'suspend')}>
                      <Pause />
                      {t.suspend}
                    </button>
                    <button disabled={busy} onClick={() => operate(action, 'stop')}>
                      <Square />
                      {t.stop}
                    </button>
                    <button disabled={busy} onClick={() => operate(action, 'restart')}>
                      <RotateCcw />
                      {t.restart}
                    </button>
                  </>
                )}
                {['queued', 'failed'].includes(action.state) && (
                  <button disabled={busy} onClick={() => operate(action, 'stop')}>
                    <Square />
                    {t.stop}
                  </button>
                )}
                {canStart(action) && (
                  <button disabled={busy} onClick={() => launch(action)}>
                    <Play />
                    {action.state === 'suspended' ? t.resume : t.start}
                  </button>
                )}
                <button className="danger" disabled={busy} onClick={() => setDeleting(true)}>
                  <Trash2 />
                  {t.delete}
                </button>
              </>
            )}
            <ErrorText message={error} />
          </div>
        </Dialog>
      )}
    </div>
  )
}

function NewWorkspace({
  auth,
  initial,
  created,
  close,
}: {
  auth: Auth
  initial: Template
  created: (w: Workspace) => void
  close: () => void
}) {
  const [template, setTemplate] = useState<string>(initial)
  const [profile, setProfile] = useState('standard')
  const [source, setSource] = useState('template')
  const snapshot = source === 'snapshot'
  const repo = source === 'clone'
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return (
    <Dialog
      title={t.newWorkspace}
      onClose={() => {
        if (!busy) close()
      }}
    >
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault()
          const form = new FormData(e.currentTarget)
          const branch = String(form.get('branch') ?? '').trim()
          if (busy || (snapshot && (!form.get('repoId') || !branch))) return
          setBusy(true)
          setError('')
          try {
            created(
              await api<Workspace>('/workspaces', {
                csrf: auth.csrf,
                body: {
                  name: String(form.get('name')).trim(),
                  profile,
                  template: repo || snapshot ? 'blank' : template,
                  ...(snapshot
                    ? { repoId: form.get('repoId'), branch }
                    : repo
                      ? {
                          repository: String(form.get('repo')).trim(),
                          ...(branch ? { branch } : {}),
                        }
                      : {}),
                },
              }),
            )
          } catch (e) {
            setError(explain(e))
          } finally {
            setBusy(false)
          }
        }}
      >
        <label>
          {t.workspaceName}
          <input
            required
            autoFocus
            name="name"
            maxLength={60}
            autoCapitalize="none"
            autoComplete="off"
          />
        </label>
        {auth.runtime === 'docker' && (
          <Select
            label={t.chooseSource}
            value={source}
            onChange={setSource}
            options={
              auth.githubApp
                ? { template: t.template, clone: t.publicImport, snapshot: t.snapshot }
                : { template: t.template, clone: t.publicImport }
            }
          />
        )}
        {snapshot ? null : repo ? (
          <>
            <label>
              {t.publicRepo}
              <input type="url" name="repo" required autoCapitalize="none" />
            </label>
            <label>
              {t.branch}
              <input name="branch" placeholder={t.defaultBranch} autoCapitalize="none" />
            </label>
          </>
        ) : (
          <Select
            label={t.template}
            value={template}
            onChange={setTemplate}
            options={t.templates}
          />
        )}
        <Select label={t.profile} value={profile} options={t.profiles} onChange={setProfile} />
        <ErrorText message={error} />
        {snapshot ? (
          <Suspense fallback={<Loading />}>
            <GitHub csrf={auth.csrf} />
          </Suspense>
        ) : (
          <button className="primary" disabled={busy}>
            <Plus />
            {busy ? t.loading : t.create}
          </button>
        )}
      </form>
    </Dialog>
  )
}

type Device = { id: string; device: string; createdAt: string; current: boolean }
function Account({
  auth,
  update,
  reload,
}: {
  auth: Auth
  update: (data: { name: string }) => Promise<void>
  reload: () => Promise<void>
}) {
  const [deleting, setDeleting] = useState(false)
  const [admin, setAdmin] = useState(false)
  const [devices, setDevices] = useState<Device[]>([])
  const [name, setName] = useState(auth.user.name)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const getDevices = () =>
    api<{ sessions: Device[] }>('/sessions')
      .then((r) => setDevices(r.sessions))
      .catch((e) => setError(explain(e)))
  useEffect(() => {
    void getDevices()
  }, [])
  const run = async (fn: () => Promise<void>) => {
    setError('')
    setBusy(true)
    try {
      await fn()
    } catch (e) {
      setError(explain(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="account stack">
      <h1>{t.account}</h1>
      {auth.user.role === 'admin' && (
        <>
          <button className="secondary" aria-expanded={admin} onClick={() => setAdmin(!admin)}>
            {t.admin}
          </button>
          {admin && (
            <Suspense fallback={<Loading />}>
              <Admin auth={auth} />
            </Suspense>
          )}
        </>
      )}
      <ErrorText message={error} />
      <form
        className="inline-form"
        onSubmit={(e) => {
          e.preventDefault()
          void run(() => update({ name: name.trim() }))
        }}
      >
        <label>
          {t.displayName}
          <input value={name} required maxLength={64} onChange={(e) => setName(e.target.value)} />
        </label>
        <button className="primary" disabled={busy || name.trim() === auth.user.name}>
          {t.save}
        </button>
      </form>
      {auth.githubApp && (
        <details>
          <summary>
            {t.githubApp} · {t.pullRequest}
          </summary>
          <Suspense fallback={<Loading />}>
            <GitHub csrf={auth.csrf} publish />
          </Suspense>
        </details>
      )}
      {!auth.demo && (
        <Suspense fallback={<Loading />}>
          <Usage />
        </Suspense>
      )}
      <h2>{t.sessions}</h2>
      {devices.map((d) => (
        <div key={d.id} className="row device">
          <Globe2 />
          <div>
            <p>{d.device}</p>
            <small>{date(d.createdAt)}</small>
          </div>
          {d.current ? (
            <small>{t.current}</small>
          ) : (
            <IconButton
              disabled={busy}
              icon={Trash2}
              label={t.revoke}
              onClick={() =>
                run(async () => {
                  await api('/sessions/' + encodeURIComponent(d.id), {
                    csrf: auth.csrf,
                    method: 'DELETE',
                  })
                  await getDevices()
                })
              }
            />
          )}
        </div>
      ))}
      <button
        className="secondary"
        disabled={busy}
        onClick={() =>
          run(async () => {
            if (auth.local && !confirm(auth.demo ? t.demoSignOut : t.signoutNote)) return
            await api('/logout', { csrf: auth.csrf, method: 'POST' })
            clearData(auth.user.id)
            navigate(home)
            await reload()
          })
        }
      >
        <LogOut />
        {t.logout}
      </button>
      {!auth.demo && (
        <a className="secondary" href={base + '/account/export'} download="devora.json">
          {t.exportAccount}
        </a>
      )}
      <button className="danger" onClick={() => setDeleting(true)}>
        {t.deleteAccount}
      </button>
      {deleting && (
        <Dialog title={t.deleteAccount} onClose={() => setDeleting(false)}>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault()
              const value = new FormData(e.currentTarget).get('confirm')
              void run(async () => {
                await api('/account', {
                  method: 'DELETE',
                  csrf: auth.csrf,
                  body: { confirm: value },
                })
                clearData(auth.user.id)
                navigate(home)
                await reload()
              })
            }}
          >
            <label>
              {t.deleteNote}
              <input name="confirm" pattern="DELETE" required autoComplete="off" />
            </label>
            <ErrorText message={error} />
            <button disabled={busy} className="danger">
              {t.deleteAccount}
            </button>
          </form>
        </Dialog>
      )}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
