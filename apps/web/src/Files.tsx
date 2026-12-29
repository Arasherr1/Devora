import { useEffect, useState, useRef } from 'react'
import {
  FilePlus2,
  FolderPlus,
  RefreshCw,
  Ellipsis,
  Copy,
  FolderInput,
  Trash2,
  Download,
  Upload,
  Search,
  ChevronRight,
  ChevronDown,
} from 'lucide-react'
import { Dialog, ErrorText, IconButton, FileIcon, Loading } from './ui'
import { t } from './i18n'
import { api, workspacePath, list, getSource, explain, type FileEntry } from './api'

type ExplorerProps = {
  id: string
  csrf: string
  active: string
  open: (path: string) => void
  refresh: number
  changed: (path?: string) => void
  dirty: (path: string) => boolean
  openRevision: (path: string) => string | undefined
  report: (error: string) => void
  root: FileEntry[]
  newFile: boolean
  finish: () => void
}
type Mutation = 'create' | 'mkdir' | 'copy' | 'rename' | 'delete'
type Menu = { entry: FileEntry; action?: Mutation; revision?: string }
const labels = {
  create: t.addFile,
  mkdir: t.addFolder,
  copy: t.copy,
  rename: t.move,
  delete: t.delete,
}
const rootDir: FileEntry = { kind: 'directory', name: '', path: '' }
function Tree({
  id,
  folder,
  active,
  open,
  refresh,
  menu,
  root,
}: {
  id: string
  folder: string
  active: string
  open: (path: string) => void
  refresh: number
  menu: (entry: FileEntry) => void
  root?: FileEntry[]
}) {
  const [entries, setEntries] = useState<FileEntry[]>()
  const [expanded, setExpanded] = useState<string[]>([])
  const [error, setError] = useState('')
  const [more, setMore] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let alive = true
    setError('')
    void (root ? Promise.resolve(root) : list(id, folder))
      .then((items) => {
        if (alive) {
          setEntries(items)
          setMore(items.length === 200)
        }
      })
      .catch((e) => {
        if (alive) setError(explain(e))
      })
    return () => {
      alive = false
    }
  }, [refresh, id, folder, root])
  if (error) return <ErrorText message={error} />
  if (!entries) return <Loading />
  return (
    <div className="tree" role="group">
      {!entries.length && <p className="muted">{t.noFiles}</p>}
      {entries.map((e) => {
        const isFolder = e.kind === 'directory'
        const isOpen = expanded.includes(e.path)
        const Chevron = isOpen ? ChevronDown : ChevronRight
        return (
          <div key={e.path}>
            <div
              className={'tree-line ' + (e.path === active ? 'selected' : '')}
              onContextMenu={(event) => {
                event.preventDefault()
                menu(e)
              }}
            >
              <button
                title={e.path}
                aria-expanded={isFolder ? isOpen : undefined}
                onClick={() =>
                  isFolder
                    ? setExpanded((prev) =>
                        isOpen ? prev.filter((x) => x !== e.path) : [...prev, e.path],
                      )
                    : open(e.path)
                }
              >
                {isFolder && <Chevron className="chevron" />}
                <FileIcon path={e.path} folder={isFolder} expanded={isOpen} />
                <span dir="auto" className="truncate">
                  {e.name}
                </span>
              </button>
              <IconButton icon={Ellipsis} label={t.more + ' · ' + e.name} onClick={() => menu(e)} />
            </div>
            {isOpen && isFolder && (
              <Tree
                id={id}
                folder={e.path}
                active={active}
                open={open}
                menu={menu}
                refresh={refresh}
              />
            )}
          </div>
        )
      })}
      {more && (
        <button
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            try {
              const next = await list(id, folder, entries.length)
              setEntries([...entries, ...next])
              setMore(next.length === 200)
            } catch (e) {
              setError(explain(e))
            } finally {
              setBusy(false)
            }
          }}
        >
          {t.loadMore}
        </button>
      )}
    </div>
  )
}
export function Files({
  id,
  csrf,
  active,
  open,
  refresh,
  changed,
  dirty,
  openRevision,
  report,
  root,
  newFile,
  finish,
}: ExplorerProps) {
  const [menu, setMenu] = useState<Menu>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const upload = useRef<HTMLInputElement>(null)
  const entry = menu?.entry ?? rootDir
  const action = menu?.action
  const folder = entry.kind === 'directory'
  const creating = action === 'create' || action === 'mkdir'
  const close = () => {
    setMenu(undefined)
    setError('')
  }
  useEffect(() => {
    if (newFile) {
      setMenu({ entry: rootDir, action: 'create' })
      finish()
    }
  }, [newFile, finish])
  async function create(path: string, content = '') {
    await api(workspacePath(id) + '/files', {
      method: 'PUT',
      csrf,
      body: { path, content, revision: null },
    })
    changed()
    open(path)
  }
  async function mutate(path: string) {
    if (!action || busy) return
    setBusy(true)
    setError('')
    try {
      if (action === 'create') await create(path)
      else {
        if (!creating && dirty(entry.path)) throw new Error(t.saveBeforeMove)
        // Pin an open file to what the user actually saw before confirming a
        // destructive action, even if polling refreshed the tab in the meantime.
        const revision = folder
          ? undefined
          : (menu?.revision ?? (await getSource(id, entry.path)).revision)
        await api(workspacePath(id) + '/files', {
          csrf,
          body: {
            action,
            path: creating ? path : entry.path,
            ...(action === 'rename' || action === 'copy' ? { to: path } : {}),
            revision,
          },
        })
        changed(action === 'rename' || action === 'delete' ? entry.path : undefined)
        if (!folder && action === 'rename') open(path)
      }
      close()
    } catch (e) {
      setError(explain(e))
    } finally {
      setBusy(false)
    }
  }
  async function download() {
    try {
      const f = await getSource(id, entry.path)
      const link = document.createElement('a')
      link.download = entry.name
      link.href = URL.createObjectURL(new Blob([f.content], { type: 'text/plain' }))
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 5000)
      close()
    } catch (e) {
      setError(explain(e))
    }
  }
  return (
    <>
      <div className="explorer-head row">
        <h3>{t.files}</h3>
        <IconButton
          icon={FilePlus2}
          label={t.addFile}
          onClick={() => setMenu({ entry: rootDir, action: 'create' })}
        />
        <IconButton
          icon={FolderPlus}
          label={t.addFolder}
          onClick={() => setMenu({ entry: rootDir, action: 'mkdir' })}
        />
        <IconButton icon={Upload} label={t.upload} onClick={() => upload.current?.click()} />
        <IconButton icon={RefreshCw} label={t.refresh} onClick={() => changed()} />
        <input
          type="file"
          hidden
          ref={upload}
          onChange={async (e) => {
            const f = e.currentTarget.files?.[0]
            e.currentTarget.value = ''
            if (!f) return
            try {
              if (f.size > 524288) throw new Error(t.unsupported)
              const text = new TextDecoder('utf-8', { fatal: true }).decode(await f.arrayBuffer())
              if (text.includes('\0')) throw new Error(t.unsupported)
              await create(f.name, text)
            } catch (e) {
              report(e instanceof TypeError ? t.unsupported : explain(e))
            }
          }}
        />
      </div>
      <div className="tree-scroll">
        <Tree
          folder=""
          root={root}
          id={id}
          open={open}
          active={active}
          refresh={refresh}
          menu={(entry) => setMenu({ entry, revision: openRevision(entry.path) })}
        />
      </div>
      {menu && (
        <Dialog
          title={action ? labels[action] : entry.name}
          onClose={() => {
            if (!busy) close()
          }}
        >
          {action ? (
            <form
              className="stack"
              onSubmit={(e) => {
                e.preventDefault()
                void mutate(String(new FormData(e.currentTarget).get('path') ?? ''))
              }}
            >
              {action === 'delete' ? (
                <p>
                  {t.confirmPath} <strong>{entry.path}</strong>?
                </p>
              ) : (
                <label>
                  {t.path}
                  <input
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    name="path"
                    required
                    autoFocus
                    defaultValue={creating && entry.path ? entry.path + '/' : entry.path}
                  />
                </label>
              )}
              <button disabled={busy} className={action === 'delete' ? 'danger' : 'primary'}>
                {labels[action]}
              </button>
            </form>
          ) : (
            <div className="stack">
              {folder && (
                <>
                  <button onClick={() => setMenu({ entry, action: 'create' })}>
                    <FilePlus2 />
                    {t.addFile}
                  </button>
                  <button onClick={() => setMenu({ entry, action: 'mkdir' })}>
                    <FolderPlus />
                    {t.addFolder}
                  </button>
                </>
              )}
              <button onClick={() => setMenu({ ...menu, action: 'rename' })}>
                <FolderInput />
                {t.move}
              </button>
              <button onClick={() => setMenu({ ...menu, action: 'copy' })}>
                <Copy />
                {t.copy}
              </button>
              {!folder && (
                <button onClick={download}>
                  <Download />
                  {t.download}
                </button>
              )}
              <button className="danger" onClick={() => setMenu({ ...menu, action: 'delete' })}>
                <Trash2 />
                {folder ? t.deleteFolder : t.deleteFile}
              </button>
            </div>
          )}
          <ErrorText message={error} />
        </Dialog>
      )}
    </>
  )
}

export function Palette({
  id,
  open,
  close,
  commands,
}: {
  id: string
  open: (path: string, match?: { line: number; query: string }) => void
  close: () => void
  commands: Record<string, () => void>
}) {
  const [query, setQuery] = useState('')
  const [content, setContent] = useState(false)
  const [matches, setMatches] = useState<{ path: string; line: number; text: string }[]>()
  const [truncated, setTruncated] = useState(false)
  const [pending, setPending] = useState(false)
  async function search() {
    if (!query.trim() || pending) return
    setError('')
    setPending(true)
    try {
      const r = await api<{ matches: NonNullable<typeof matches>; truncated: boolean }>(
        workspacePath(id) + '/search?q=' + encodeURIComponent(query.trim()),
      )
      setMatches(r.matches)
      setTruncated(r.truncated)
    } catch (e) {
      setError(explain(e))
    } finally {
      setPending(false)
    }
  }
  const [paths, setPaths] = useState<string[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    let alive = true
    const folders = ['']
    const names: string[] = []
    async function scan() {
      for (let i = 0; alive && i < Math.min(folders.length, 24) && names.length < 300; i++) {
        const result = await list(id, folders[i])
        for (const e of result) {
          if (e.kind === 'directory') {
            if (!['node_modules', '.git', 'dist', 'vendor', '.venv'].includes(e.name))
              folders.push(e.path)
          } else names.push(e.path)
        }
        if (alive) setPaths(names.slice(0, 300))
      }
    }
    void scan()
      .catch((e) => {
        if (alive) setError(explain(e))
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [id])
  const includes = (s: string) => s.toLowerCase().includes(query.toLowerCase())
  const files = paths.filter(includes)
  const actions = Object.entries(commands).filter(([name]) => includes(name))
  return (
    <Dialog title={t.palette} onClose={close}>
      <label className="check">
        <input type="checkbox" checked={content} onChange={(e) => setContent(e.target.checked)} />
        {t.searchText}
      </label>
      <div className="row palette-input">
        <label className="search">
          <Search />
          <input
            type="search"
            maxLength={120}
            aria-label={content ? t.searchText : t.searchPath}
            autoFocus
            value={query}
            disabled={pending}
            onChange={(e) => {
              setQuery(e.target.value)
              setMatches(undefined)
            }}
            onKeyDown={(e) => {
              if (content) {
                if (e.key === 'Enter') void search()
                return
              }
              if (e.key === 'Enter' && (files[0] || actions[0])) {
                close()
                if (files[0]) open(files[0])
                else actions[0][1]()
              }
            }}
            placeholder={t.query}
          />
        </label>
        {content && (
          <button className="primary" disabled={pending || !query.trim()} onClick={search}>
            {t.search}
          </button>
        )}
      </div>
      <div className="palette">
        <ErrorText message={error} />
        {content ? (
          <>
            {pending && <Loading />}
            {matches &&
              matches.map((m) => (
                <button
                  key={m.path + ':' + m.line}
                  onClick={() => {
                    close()
                    open(m.path, { line: m.line, query: query.trim() })
                  }}
                >
                  <span className="truncate">
                    {m.path} · {m.line}
                    <br />
                    <small>{m.text}</small>
                  </span>
                </button>
              ))}
            {matches?.length === 0 && <p>{t.noResults}</p>}
            {matches && truncated && <small>{t.searchLimit}</small>}
          </>
        ) : (
          <>
            {files.map((p) => (
              <button
                key={p}
                onClick={() => {
                  close()
                  open(p)
                }}
              >
                <FileIcon path={p} />
                <span className="truncate">{p}</span>
              </button>
            ))}
            {loading && <small>{t.loading}</small>}
            {paths.length === 300 && <small>{t.moreResults}</small>}
            {actions.length > 0 && <h3>{t.commands}</h3>}
            {actions.map(([title, fn]) => (
              <button
                key={title}
                onClick={() => {
                  close()
                  fn()
                }}
              >
                {title}
              </button>
            ))}
            {!loading && !actions.length && !files.length && <p>{t.noResults}</p>}
          </>
        )}
      </div>
    </Dialog>
  )
}
