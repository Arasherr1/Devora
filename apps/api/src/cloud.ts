import type { Database, Query } from './db.ts'
import { audit } from './auth.ts'
import { Fault, type Config } from './config.ts'
import type { Runtime } from './runtime.ts'
import { type Creation, templates } from './templates.ts'

type Workspace = Creation & {
  id: string
  state: string
  reserved: boolean
  initialized: boolean
  user_id: string
  run_id: string
  repo_id: string | null
}
const fields =
  'id,name,state,profile,template,repository,error,created_at AS "createdAt",updated_at AS "updatedAt"'
const lock = async (q: Query) =>
  (await q.query<{ draining: boolean }>('SELECT draining FROM settings FOR UPDATE')).rows[0]
export function cloud(
  db: Database,
  cfg: Config,
  rt: Runtime,
  archive?: (userId: string, repoId: string, branch: string) => Promise<Uint8Array>,
) {
  const mode = cfg.RUNTIME
  async function owned(user: string, id: string, running = true, touch = running) {
    const row = (
      await db.query<Workspace>(
        'SELECT * FROM workspaces WHERE id=$1 AND user_id=$2 AND runtime=$3',
        [id, user, mode],
      )
    ).rows[0]
    if (!row) throw new Fault(404, 'Workspace not found')
    if (running && row.state !== 'running') throw new Fault(409, 'Workspace is not running')
    if (touch)
      await db.query(
        "UPDATE workspaces SET last_active=now() WHERE id=$1 AND run_id=$2 AND state='running' AND last_active<now()-interval '10 seconds'",
        [id, row.run_id],
      )
    return row
  }
  async function capacity(q: Query, profile: Creation['profile'], creating: boolean) {
    const row = (
      await q.query<{ cores: number; memory_mb: number; storage: number; queued: number }>(
        `SELECT cores,memory_mb,
          (SELECT count(*)::int FROM workspaces WHERE state='queued') AS queued,
          (SELECT coalesce(sum(CASE WHEN w.runtime='storage' THEN 16 ELSE wp.disk_mb END),0)
             FROM workspaces w JOIN profiles wp ON wp.id=w.profile)
          + CASE WHEN $2::boolean THEN (CASE WHEN $3='storage' THEN 16 ELSE disk_mb END) ELSE 0 END AS storage
        FROM profiles WHERE id=$1`,
        [profile, creating, mode],
      )
    ).rows[0]
    if (!row || row.cores > cfg.CAPACITY_CORES || row.memory_mb > cfg.CAPACITY_MB)
      throw new Fault(409, 'Profile exceeds node capacity')
    if (Number(row.storage) > cfg.CAPACITY_STORAGE_MB)
      throw new Fault(409, 'Persistent storage fully reserved')
    if (row.queued >= 50) throw new Fault(429, 'Workspace queue is full')
  }
  async function create(user: string, input: Creation, key?: string) {
    if (input.repoId && (!archive || !input.branch || input.repository))
      throw new Fault(400, 'Invalid or disabled snapshot import')
    if ((input.repository || input.repoId) && !rt.docker)
      throw new Fault(409, 'Import requires compute')
    return db.transaction(async (q) => {
      const settings = await lock(q)
      if (key) {
        const existing = (
          await q.query(
            'SELECT ' +
              fields +
              ',runtime,repo_id,branch FROM workspaces WHERE user_id=$1 AND request_key=$2',
            [user, key],
          )
        ).rows[0]
        if (existing) {
          const { runtime, repo_id, branch, ...result } = existing
          if (
            runtime !== mode ||
            repo_id !== (input.repoId ?? null) ||
            branch !== (input.branch ?? null) ||
            result.name !== input.name ||
            result.repository !== (input.repository ?? null) ||
            result.template !== input.template ||
            result.profile !== input.profile
          )
            throw new Fault(409, 'Idempotency key already used for another request')
          return result
        }
      }
      if (settings.draining) throw new Fault(503, 'Node draining')
      const count = (
        await q.query<{ total: number; mine: number }>(
          'SELECT count(*)::int AS total,count(*) FILTER (WHERE user_id=$1)::int AS mine FROM workspaces',
          [user],
        )
      ).rows[0]
      if (count.mine >= 12 || count.total >= 400)
        throw new Fault(429, 'Workspace or queue limit reached')
      await capacity(q, input.profile, true)
      const { name, profile, template, repository, branch } = input
      const row = (
        await q.query<Workspace>(
          `INSERT INTO workspaces(user_id,name,profile,template,repository,branch,runtime,state,request_key,repo_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'queued',$8,$9) RETURNING ` + fields,
          [
            user,
            name,
            profile,
            template,
            repository ?? null,
            branch ?? null,
            mode,
            key ?? null,
            input.repoId ?? null,
          ],
        )
      ).rows[0]
      await audit(q, user, 'workspace.created', row.id)
      return row
    })
  }
  async function reserve() {
    return db.transaction(async (q) => {
      if ((await lock(q)).draining) return
      // Sort by active reservations per principal, then oldest request.
      const candidate = (
        await q.query<Workspace>(
          `WITH used AS (
       SELECT coalesce(sum(cores),0) cores,coalesce(sum(memory_mb),0) memory FROM workspaces w JOIN profiles p ON w.profile=p.id WHERE reserved
     ), owners AS (SELECT user_id,count(*) n FROM workspaces WHERE reserved GROUP BY user_id)
     SELECT w.* FROM workspaces w JOIN users u ON u.id=w.user_id JOIN profiles p ON p.id=w.profile
     LEFT JOIN owners a ON w.user_id=a.user_id CROSS JOIN used
     WHERE w.state='queued' AND w.runtime=$1 AND NOT u.suspended AND coalesce(a.n,0)<u.active_limit
       AND used.cores+p.cores<=$2 AND used.memory+p.memory_mb<=$3
     ORDER BY coalesce(a.n,0),w.updated_at,w.id LIMIT 1 FOR UPDATE OF w`,
          [mode, cfg.CAPACITY_CORES, cfg.CAPACITY_MB],
        )
      ).rows[0]
      if (candidate)
        await q.query(
          "UPDATE workspaces SET state='provisioning',reserved=true,updated_at=now() WHERE id=$1",
          [candidate.id],
        )
      return candidate
    })
  }
  async function release(id: string, state: string, error?: string) {
    await db.query(
      'UPDATE workspaces SET state=$2,reserved=false,error=$3,updated_at=now() WHERE id=$1',
      [id, state, error ?? null],
    )
  }
  async function halt(id: string, deleting = false) {
    if (!rt.docker) return
    try {
      const current = await rt.compute<{ running: boolean }>(id, '')
      if (current.running) await rt.compute(id, '/stop', 'POST')
    } catch (e) {
      if (!(e instanceof Fault && e.statusCode === 404)) throw e
    }
    if (deleting) await rt.compute(id, '', 'DELETE')
  }
  async function failed(id: string, message: string) {
    await db.query("UPDATE workspaces SET state='failed',error=$2,updated_at=now() WHERE id=$1", [
      id,
      message,
    ])
  }
  async function provision(w: Workspace) {
    try {
      if (rt.docker) {
        if (w.initialized) await rt.compute(w.id, '/start', 'POST')
        else await rt.compute(w.id, '', 'POST', { profile: w.profile })
      }
      if (!w.initialized) {
        if (w.repo_id) {
          if (!archive || !w.branch) throw new Fault(503, 'Repository authorization unavailable')
          const body = await archive(w.user_id, w.repo_id, w.branch)
          await rt.importArchive(w.id, body)
        } else if (w.repository) {
          await rt.compute(w.id, '/git', 'POST', {
            action: 'clone',
            repository: w.repository,
            branch: w.branch ?? '',
          })
        } else {
          for (const [path, content] of Object.entries(templates[w.template])) {
            if (path.includes('/'))
              await rt.edit(w.id, { action: 'mkdir', path: path.split('/')[0] })
            await rt.write(w.id, path, content, null)
          }
        }
      }
      await db.query(
        "UPDATE workspaces SET initialized=true,run_id=gen_random_uuid(),state='running',updated_at=now(),last_active=now() WHERE id=$1",
        [w.id],
      )
    } catch {
      try {
        await halt(w.id)
        await release(
          w.id,
          'failed',
          w.repository || w.repo_id
            ? 'Import failed. Verify repository and network access.'
            : 'Workspace startup failed. Check compute availability.',
        )
      } catch {
        await failed(w.id, 'Compute unreachable. Reservation retained until stop is confirmed.')
      }
    }
  }
  let work: Promise<void> | undefined
  function schedule() {
    if (!work)
      work = (async () => {
        for (let i = 0; i < 40; i++) {
          const w = await reserve()
          if (!w) break
          await provision(w)
        }
      })().finally(() => {
        work = undefined
      })
    return work
  }
  async function operate(
    user: string,
    id: string,
    action: string,
    name?: string,
    idle = false,
    actor = user,
  ) {
    const target =
      action === 'delete' ? 'deleting' : action === 'suspend' ? 'suspending' : 'stopping'
    const change = await db.transaction(async (q) => {
      const settings = await lock(q)
      const w = (
        await q.query<Workspace>(
          `SELECT * FROM workspaces WHERE id=$1 AND user_id=$2 AND runtime=$3
      AND (NOT $4::boolean OR last_active<now()-$5::int*interval '1 minute') FOR UPDATE`,
          [id, user, mode, idle, cfg.IDLE_MINUTES],
        )
      ).rows[0]
      if (!w) throw new Fault(404, 'Workspace not found')
      if (action === 'delete' && w.name !== name) throw new Fault(400, 'Confirm the workspace name')
      if (['provisioning', 'deleting', 'stopping', 'suspending'].includes(w.state))
        throw new Fault(409, 'Operation in progress')
      if (['start', 'resume', 'restart'].includes(action) && settings.draining)
        throw new Fault(503, 'Node draining')
      const starting = action === 'start' || action === 'resume'
      if (starting && ['running', 'queued'].includes(w.state)) return false
      if (
        (action === 'stop' && w.state === 'stopped') ||
        (action === 'suspend' && w.state === 'suspended')
      )
        return false
      if ((action === 'suspend' || action === 'restart') && w.state !== 'running')
        throw new Fault(409, 'Workspace is not running')
      if (starting || action === 'restart') await capacity(q, w.profile, false)
      if (starting && w.reserved) throw new Fault(409, 'Confirm stop first')
      await q.query('UPDATE workspaces SET state=$2,error=null,updated_at=now() WHERE id=$1', [
        id,
        starting ? 'queued' : target,
      ])
      await audit(q, actor, 'workspace.' + action, id)
      return !starting
    })
    if (change) {
      try {
        await halt(id, action === 'delete')
        if (action === 'delete') await db.query('DELETE FROM workspaces WHERE id=$1', [id])
        else
          await release(
            id,
            action === 'suspend' ? 'suspended' : action === 'restart' ? 'queued' : 'stopped',
          )
      } catch {
        await failed(id, 'Unable to confirm operation. Retry stop or deletion.')
        throw new Fault(503, 'Unable to confirm operation')
      }
    }
    return action === 'delete'
      ? { ok: true }
      : (await db.query('SELECT ' + fields + ' FROM workspaces WHERE id=$1', [id])).rows[0]
  }
  async function recover() {
    const stale = (
      await db.query<Workspace>(
        "SELECT * FROM workspaces WHERE runtime=$1 AND state IN ('provisioning','suspending','stopping','deleting','running')",
        [mode],
      )
    ).rows
    for (const w of stale) {
      try {
        if (w.state === 'running') {
          if (!rt.docker || (await rt.compute<{ running: boolean }>(w.id, '')).running) continue
          await release(w.id, 'stopped')
        } else {
          await halt(w.id)
          await release(
            w.id,
            'stopped',
            w.state === 'deleting' ? 'Interrupted deletion. Confirm again.' : undefined,
          )
        }
      } catch {
        await failed(w.id, 'Reconciliation failed. Confirm stop before starting.')
      }
    }
  }
  async function expire() {
    const stale = await db.query<Workspace>(
      "SELECT * FROM workspaces WHERE runtime=$1 AND state='running' AND last_active<now()-$2::int*interval '1 minute'",
      [mode, cfg.IDLE_MINUTES],
    )
    for (const w of stale.rows)
      await operate(w.user_id, w.id, 'suspend', undefined, true).catch((e) => {
        if (!(e instanceof Fault)) throw e
      })
    await db.query('DELETE FROM oauth_states WHERE expires_at<now()')
    await db.query('DELETE FROM sessions WHERE expires_at<now()')
  }
  async function list(user: string) {
    return (
      await db.query(
        'SELECT ' +
          fields +
          ' FROM workspaces WHERE user_id=$1 AND runtime=$2 ORDER BY updated_at DESC',
        [user, mode],
      )
    ).rows
  }
  return { list, create, owned, schedule, operate, recover, expire, idle: () => work }
}
export type Cloud = ReturnType<typeof cloud>
