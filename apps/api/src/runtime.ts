import { z } from 'zod'
import type { Database, Query } from './db.ts'
import { type Config, Fault } from './config.ts'

export const filePath = z
  .string()
  .min(1)
  .max(512)
  .refine(
    (s) =>
      !s.includes('\\') &&
      !Array.from(s).some((c) => c.charCodeAt(0) < 32) &&
      s
        .split('/')
        .every(
          (p) => p !== '' && p !== '.' && p !== '..' && p !== '.git' && Buffer.byteLength(p) <= 255,
        ),
  )
const rev = z.string().min(1).max(128)
export const writeSchema = z
  .object({
    path: filePath,
    content: z.string().refine((s) => !s.includes('\0') && Buffer.byteLength(s) <= 1048576),
    revision: rev.nullable(),
  })
  .strict()
export const editSchema = z
  .object({
    action: z.enum(['mkdir', 'rename', 'copy', 'delete']),
    path: filePath,
    to: filePath.optional(),
    revision: rev.optional(),
  })
  .strict()
export const branch = z
  .string()
  .regex(/^[A-Za-z0-9][\w./-]{0,127}$/)
  .refine((s) => !s.includes('..') && !s.includes('//') && !s.endsWith('.lock'))
export const gitSchema = z
  .object({
    action: z.enum([
      'status',
      'diff',
      'stage',
      'unstage',
      'commit',
      'branches',
      'switch',
      'branch',
      'log',
      'init',
      'fetch',
      'pull',
      'push',
    ]),
    path: filePath.optional(),
    branch: branch.optional(),
    staged: z.boolean().optional(),
    message: z.string().trim().min(1).max(4096).optional(),
  })
  .strict()
type Edit = z.infer<typeof editSchema>
type File = { path: string; revision: string; content: string }
type Directory = { entries: { path: string; name: string; kind: 'file' | 'directory' }[] }

export const computeUrl = 'http://127.0.0.1:7070/v1/workspaces/'
export function runtime(db: Database, cfg: Config) {
  const docker = cfg.RUNTIME === 'docker'
  async function compute<T>(
    id: string,
    suffix: string,
    method = 'GET',
    body?: unknown,
  ): Promise<T> {
    if (!docker) throw new Fault(503, 'Compute is disabled')
    const response = await fetch(computeUrl + z.uuid().parse(id) + suffix, {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + cfg.COMPUTE_TOKEN },
      signal: AbortSignal.timeout(95000),
      redirect: 'error',
    }).catch(() => {
      throw new Fault(503, 'Compute unavailable')
    })
    const data = await response.json().catch(() => null)
    if (!response.ok)
      throw new Fault(
        response.status,
        response.status === 409
          ? 'Conflict. Refresh and try again.'
          : response.status === 404
            ? 'Path or workspace unavailable'
            : 'Compute request failed',
      )
    return data as T
  }
  async function lock(q: Query, id: string, path: string) {
    if (!(await q.query('SELECT id FROM workspaces WHERE id=$1 FOR UPDATE', [id])).rows.length)
      throw new Fault(404, 'Workspace unavailable')
    const parent = path.split('/').slice(0, -1).join('/')
    if (
      parent &&
      !(
        await q.query('SELECT 1 FROM files WHERE workspace_id=$1 AND path=$2 AND content IS NULL', [
          id,
          parent,
        ])
      ).rows.length
    )
      throw new Fault(404, 'Parent directory missing')
  }
  async function quota(q: Query, id: string) {
    const usage = (
      await q.query<{ n: number; bytes: number }>(
        'SELECT count(*)::int n,coalesce(sum(octet_length(content)),0)::bigint bytes FROM files WHERE workspace_id=$1',
        [id],
      )
    ).rows[0]
    if (Number(usage.bytes) > 16 * 1024 * 1024 || usage.n > 2000)
      throw new Fault(413, 'Storage mode quota exceeded')
    await q.query('UPDATE workspaces SET updated_at=now() WHERE id=$1', [id])
  }
  async function files(id: string, path: string, offset = 0): Promise<File | Directory> {
    if (path) filePath.parse(path)
    if (docker)
      return compute(id, '/files?' + new URLSearchParams({ path, offset: String(offset) }))
    if (path) {
      const entry = (
        await db.query<File>(
          'SELECT path,revision,content FROM files WHERE workspace_id=$1 AND path=$2',
          [id, path],
        )
      ).rows[0]
      if (!entry) throw new Fault(404, 'Path not found')
      if (entry.content !== null) return entry
    }
    const prefix = path ? path + '/' : ''
    const entries = (
      await db.query<{ path: string; kind: 'file' | 'directory' }>(
        `SELECT path,CASE WHEN content IS NULL THEN 'directory' ELSE 'file' END kind FROM files
    WHERE workspace_id=$1 AND starts_with(path,$2) AND strpos(substr(path,char_length($2)+1),'/')=0 ORDER BY kind,path LIMIT 200 OFFSET $3`,
        [id, prefix, offset],
      )
    ).rows
    return { entries: entries.map((e) => ({ ...e, name: e.path.slice(prefix.length) })) }
  }
  async function read(id: string, path: string) {
    const result = await files(id, path)
    if (!('content' in result)) throw new Fault(400, 'Expected a text file')
    return result
  }
  async function list(id: string, path: string, offset = 0) {
    const result = await files(id, path, offset)
    if (!('entries' in result)) throw new Fault(400, 'Expected a folder')
    return result
  }
  async function write(id: string, path: string, content: string, revision: string | null) {
    const input = writeSchema.parse({ path, content, revision })
    if (docker) return compute<Pick<File, 'path' | 'revision'>>(id, '/files', 'PUT', input)
    return db.transaction(async (q) => {
      await lock(q, id, path)
      const sql =
        revision === null
          ? 'INSERT INTO files(workspace_id,path,content) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING'
          : 'UPDATE files SET content=$3,revision=gen_random_uuid(),updated_at=now() WHERE workspace_id=$1 AND path=$2 AND revision::text=$4 AND content IS NOT NULL'
      const result = (
        await q.query<Pick<File, 'path' | 'revision'>>(
          sql + ' RETURNING path,revision',
          revision === null ? [id, path, content] : [id, path, content, revision],
        )
      ).rows[0]
      if (!result) throw new Fault(409, 'File changed. Reopen it before saving.')
      await quota(q, id)
      return result
    })
  }
  async function edit(id: string, input: Edit) {
    const { action, path, to, revision } = editSchema.parse(input)
    if (docker) return compute(id, '/files', 'POST', input)
    return db.transaction(async (q) => {
      await lock(q, id, path)
      const existing = (
        await q.query<{ revision: string; directory: boolean }>(
          'SELECT revision,content IS NULL AS directory FROM files WHERE workspace_id=$1 AND path=$2',
          [id, path],
        )
      ).rows[0]
      if (action === 'mkdir') {
        if (existing) throw new Fault(409, 'Path exists')
        await q.query('INSERT INTO files(workspace_id,path) VALUES ($1,$2)', [id, path])
      } else {
        if (!existing) throw new Fault(404, 'Path not found')
        if (revision && existing.revision !== revision) throw new Fault(409, 'File changed')
        if (action === 'delete') {
          if (
            existing.directory &&
            (
              await q.query(
                'SELECT 1 FROM files WHERE workspace_id=$1 AND starts_with(path,$2) LIMIT 1',
                [id, path + '/'],
              )
            ).rows.length
          )
            throw new Fault(409, 'Folder is not empty')
          await q.query('DELETE FROM files WHERE workspace_id=$1 AND path=$2', [id, path])
        } else {
          if (!to || to.startsWith(path + '/')) throw new Fault(400, 'Invalid destination')
          await lock(q, id, to)
          if (
            (await q.query('SELECT 1 FROM files WHERE workspace_id=$1 AND path=$2', [id, to])).rows
              .length
          )
            throw new Fault(409, 'Destination exists')
          const selection =
            " FROM files WHERE workspace_id=$1 AND (path=$2 OR starts_with(path,$2 || '/'))"
          const paths = (await q.query<{ path: string }>('SELECT path' + selection, [id, path]))
            .rows
          for (const src of paths) filePath.parse(to + src.path.slice(path.length))
          await q.query(
            'INSERT INTO files(workspace_id,path,content) SELECT workspace_id,$3 || substr(path,char_length($2)+1),content' +
              selection,
            [id, path, to],
          )
          if (action === 'rename') await q.query('DELETE' + selection, [id, path])
        }
      }
      await quota(q, id)
      return { ok: true }
    })
  }
  async function importArchive(id: string, body: Uint8Array) {
    if (!docker || !body.length || body.length > 8 * 1024 * 1024)
      throw new Fault(400, 'Invalid archive')
    const r = await fetch(computeUrl + z.uuid().parse(id) + '/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/gzip', Authorization: 'Bearer ' + cfg.COMPUTE_TOKEN },
      body: new Uint8Array(body),
      signal: AbortSignal.timeout(60000),
      redirect: 'error',
    })
    if (!r.ok) throw new Fault(422, 'Workspace rejected archive')
    await r.json()
  }
  return { read, list, write, edit, files, compute, docker, importArchive }
}
export type Runtime = ReturnType<typeof runtime>
