import { useEffect, useState } from 'react'
import { ArrowUpRight } from 'lucide-react'
import { api, explain } from './api'
import { t } from './i18n'
import { ErrorText, Loading, Select } from './ui'

type Repository = {
  id: string
  fullName: string
  private: boolean
  defaultBranch: string
  canPush: boolean
}
type Index = { repositories: Repository[]; installationUrl: string }
const path = '/github/repositories'
const githubLink = (url: string) => {
  try {
    return new URL(url).origin === 'https://github.com'
  } catch {
    return false
  }
}

export default function GitHub({ csrf, publish = false }: { csrf: string; publish?: boolean }) {
  const [index, setIndex] = useState<Index>()
  const [repoId, setRepo] = useState('')
  const [branches, setBranches] = useState<string[]>()
  const [base, setBase] = useState('')
  const [head, setHead] = useState('')
  const [result, setResult] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const repo = index?.repositories.find((r) => r.id === repoId)
  useEffect(() => {
    let current = true
    void api<Index>(path)
      .then((data) => {
        if (!current) return
        setIndex(data)
        setRepo(data.repositories[0]?.id ?? '')
      })
      .catch((e) => {
        if (current) setError(explain(e))
      })
    return () => {
      current = false
    }
  }, [])
  useEffect(() => {
    if (!repo) return
    let current = true
    setError('')
    setResult('')
    setBranches(undefined)
    void api<{ branches: string[] }>(path + '/' + encodeURIComponent(repo.id) + '/branches')
      .then(({ branches }) => {
        if (!current) return
        const defaultBranch = branches.includes(repo.defaultBranch)
          ? repo.defaultBranch
          : branches[0]
        setBranches(branches)
        setBase(defaultBranch ?? '')
        setHead(branches.find((x) => x !== defaultBranch) ?? '')
      })
      .catch((e) => {
        if (current) setError(explain(e))
      })
    return () => {
      current = false
    }
  }, [repo])
  const choices = Object.fromEntries((branches ?? []).map((b) => [b, b]))
  return (
    <div className="stack">
      <ErrorText message={error} />
      {!index && !error && <Loading />}
      {index && githubLink(index.installationUrl) && (
        <a
          className="secondary"
          href={index.installationUrl}
          target="_blank"
          rel="noopener noreferrer"
        >
          {t.install}
          <ArrowUpRight />
        </a>
      )}
      {index && !index.repositories.length && <p>{t.noRepositories}</p>}
      {index && repo && (
        <>
          <Select
            label={t.repository}
            value={repoId}
            onChange={setRepo}
            options={Object.fromEntries(
              index.repositories.map((r) => [
                r.id,
                r.fullName + ' · ' + (r.private ? t.private : t.public),
              ]),
            )}
          />
          {!branches && !error && <Loading />}
          {branches?.length === 0 && <p>{t.noResults}</p>}
          {branches?.length ? (
            <Select
              label={publish ? t.base : t.branch}
              value={base}
              onChange={setBase}
              options={choices}
            />
          ) : null}
          {publish && branches && branches.length > 1 && (
            <form
              key={repo.id}
              className="stack"
              onSubmit={async (e) => {
                e.preventDefault()
                const data = new FormData(e.currentTarget)
                if (data.get('confirmRepository') !== repo.fullName || base === head || busy) return
                setError('')
                setBusy(true)
                try {
                  const { url } = await api<{ url: string }>(
                    path + '/' + encodeURIComponent(repo.id) + '/pulls',
                    {
                      csrf,
                      body: {
                        head,
                        base,
                        title: data.get('title'),
                        body: data.get('body'),
                        confirmRepository: repo.fullName,
                      },
                    },
                  )
                  if (!githubLink(url)) throw new Error(t.badURL)
                  setResult(url)
                } catch (e) {
                  setError(explain(e))
                } finally {
                  setBusy(false)
                }
              }}
            >
              <Select label={t.head} value={head} onChange={setHead} options={choices} />
              <label>
                {t.title}
                <input required name="title" maxLength={120} />
              </label>
              <label>
                {t.descriptionPR}
                <textarea name="body" maxLength={2000} />
              </label>
              <label>
                {t.reviewPR} · {repo.fullName}
                <input
                  required
                  autoCapitalize="none"
                  name="confirmRepository"
                  onChange={(e) =>
                    e.target.setCustomValidity(e.target.value === repo.fullName ? '' : t.reviewPR)
                  }
                />
              </label>
              {result ? (
                <a href={result} className="primary" target="_blank" rel="noopener noreferrer">
                  {t.viewPR}
                  <ArrowUpRight />
                </a>
              ) : (
                <button className="primary" disabled={busy || base === head}>
                  {t.publish}
                </button>
              )}
            </form>
          )}
        </>
      )}
      {!publish && (
        <>
          <input type="hidden" name="repoId" value={repoId} />
          <input type="hidden" name="branch" value={base} />
          <p>{t.snapshotNote}</p>
          <button className="primary" disabled={!repo || !branches?.length || !base}>
            {t.create}
          </button>
        </>
      )}
    </div>
  )
}
