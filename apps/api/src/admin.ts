import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { type Config, Fault } from './config.ts'
import { audit } from './auth.ts'
import type { Cloud } from './cloud.ts'
import type { Database } from './db.ts'
import type { Runtime } from './runtime.ts'

const target = (req: FastifyRequest) => z.object({ id: z.uuid() }).parse(req.params).id
export function operations(
  app: FastifyInstance,
  db: Database,
  cfg: Config,
  manager: Cloud,
  rt: Runtime,
) {
  const path = '/api/v1/admin'
  const bounds = [0.025, 0.05, 0.1, 0.2, 0.3, 0.5, 1, 2, 5, 10]
  const buckets = bounds.map(() => 0)
  const counters = { requests: 0, failures: 0, seconds: 0 }
  app.addHook('onResponse', async (_req, reply) => {
    counters.requests++
    if (reply.statusCode >= 500) counters.failures++
    const elapsed = reply.elapsedTime / 1000
    counters.seconds += elapsed
    bounds.forEach((bound, i) => {
      if (elapsed <= bound) buckets[i]++
    })
  })
  const requireAdmin = async (req: FastifyRequest) => {
    if (req.actor.role !== 'admin') throw new Fault(403, 'Administrator access required')
  }
  async function usage() {
    const {
      rows: [row],
    } = await db.query<{
      cores: number
      memory: number
      queued: number
      disk: string
      storage: string
      units: string
    }>(`
    SELECT COALESCE(SUM(p.cores) FILTER(WHERE w.reserved),0) AS cores,
      COALESCE(SUM(p.memory_mb) FILTER(WHERE w.reserved),0) AS memory,
      COUNT(*) FILTER(WHERE w.state='queued') AS queued,
      COALESCE(SUM(CASE WHEN w.runtime='storage' THEN 16 ELSE p.disk_mb END),0) AS disk,
      (SELECT COALESCE(SUM(octet_length(content)),0) FROM files) AS storage,
      (SELECT COALESCE(SUM(units),0) FROM intelligence_usage WHERE day=(now() AT TIME ZONE 'UTC')::date) AS units
    FROM workspaces w JOIN profiles p ON p.id=w.profile`)
    return {
      cores: cfg.CAPACITY_CORES,
      memoryMb: cfg.CAPACITY_MB,
      usedCores: Number(row.cores),
      usedMb: Number(row.memory),
      queued: Number(row.queued),
      storageBytes: Number(row.storage),
      diskMb: cfg.CAPACITY_STORAGE_MB,
      reservedDiskMb: Number(row.disk),
      aiUnits: Number(row.units),
    }
  }
  app.get('/api/v1/usage', async (req) => {
    const {
      rows: [row],
    } = await db.query<{
      active: number
      limit_active: number
      queued: number
      cores: string
      memory: string
      disk: string
      bytes: string
      ai_units: number
      ai_requests: number
    }>(
      `SELECT u.active_limit AS limit_active,
        count(w.id) FILTER (WHERE reserved)::int AS active,
        count(w.id) FILTER (WHERE w.state='queued')::int AS queued,
        coalesce(sum(p.cores) FILTER(WHERE reserved),0) AS cores,
        coalesce(sum(p.memory_mb) FILTER(WHERE reserved),0) AS memory,
        coalesce(sum(CASE WHEN w.runtime='storage' THEN 16 ELSE p.disk_mb END),0) AS disk,
        (SELECT coalesce(sum(octet_length(f.content)),0) FROM files f JOIN workspaces s ON s.id=f.workspace_id WHERE s.user_id=u.id) AS bytes,
        coalesce(a.units,0) AS ai_units, coalesce(a.requests,0) AS ai_requests
       FROM users u LEFT JOIN workspaces w ON w.user_id=u.id LEFT JOIN profiles p ON w.profile=p.id
       LEFT JOIN intelligence_usage a ON a.user_id=u.id AND a.day=(now() AT TIME ZONE 'UTC')::date
       WHERE u.id=$1 GROUP BY u.id,a.units,a.requests`,
      [req.actor.id],
    )
    return {
      active: row.active,
      limit: row.limit_active,
      queued: row.queued,
      cores: Number(row.cores),
      memoryMb: Number(row.memory),
      reservedDiskMb: Number(row.disk),
      storageBytes: Number(row.bytes),
      aiUnits: row.ai_units,
      aiRequests: row.ai_requests,
    }
  })
  app.get(path + '/metrics', { preHandler: requireAdmin }, async (req, reply) => {
    const u = await usage()
    await audit(db, req.actor.id, 'admin.metrics')
    return reply
      .type('text/plain; version=0.0.4')
      .send(
        [
          'devora_requests_total ' + counters.requests,
          'devora_errors_total ' + counters.failures,
          '# TYPE devora_http_duration_seconds histogram',
          ...bounds.map(
            (limit, i) => 'devora_http_duration_seconds_bucket{le="' + limit + '"} ' + buckets[i],
          ),
          'devora_http_duration_seconds_bucket{le="+Inf"} ' + counters.requests,
          'devora_http_duration_seconds_sum ' + counters.seconds,
          'devora_http_duration_seconds_count ' + counters.requests,
          'devora_reserved_cores ' + u.usedCores,
          'devora_reserved_memory_mib ' + u.usedMb,
          'devora_reserved_storage_mib ' + u.reservedDiskMb,
          'devora_storage_capacity_mib ' + u.diskMb,
          'devora_queue_depth ' + u.queued,
          'devora_database_source_bytes ' + u.storageBytes,
          'devora_ai_units_today ' + u.aiUnits,
          '',
        ].join('\n'),
      )
  })
  app.get(path, { preHandler: requireAdmin }, async (req) => {
    await audit(db, req.actor.id, 'admin.view')
    return {
      draining: (await db.query('SELECT draining FROM settings')).rows[0].draining,
      capacity: await usage(),
      users: (
        await db.query(
          'SELECT id,name,suspended,active_limit AS "activeLimit" FROM users ORDER BY created_at DESC LIMIT 200',
        )
      ).rows,
      workspaces: (
        await db.query(
          'SELECT id,name,state,profile,user_id AS "userId" FROM workspaces WHERE runtime=$1 ORDER BY updated_at DESC LIMIT 400',
          [cfg.RUNTIME],
        )
      ).rows,
      events: (
        await db.query(
          'SELECT action,actor,created_at AS "createdAt" FROM audit ORDER BY sequence DESC LIMIT 50',
        )
      ).rows,
    }
  })
  app.patch(path, { preHandler: requireAdmin }, async (req) => {
    const { draining } = z.object({ draining: z.boolean() }).strict().parse(req.body)
    await db.transaction(async (q) => {
      await q.query('UPDATE settings SET draining=$1', [draining])
      await audit(q, req.actor.id, draining ? 'admin.drain' : 'admin.accept')
    })
    return { ok: true }
  })
  app.patch(path + '/users/:id', { preHandler: requireAdmin }, async (req) => {
    const id = target(req)
    const { suspended, activeLimit } = z
      .object({
        suspended: z.boolean().optional(),
        activeLimit: z.number().int().min(0).max(12).optional(),
      })
      .strict()
      .parse(req.body)
    if (
      (suspended && id === req.actor.id) ||
      (suspended === undefined && activeLimit === undefined)
    )
      throw new Fault(400, 'Invalid account operation')
    await db.transaction(async (q) => {
      const changed = await q.query(
        'UPDATE users SET suspended=coalesce($2,suspended), active_limit=coalesce($3,active_limit) WHERE id=$1 RETURNING id',
        [id, suspended ?? null, activeLimit ?? null],
      )
      if (!changed.rows.length) throw new Fault(404, 'Unknown user')
      if (suspended) await q.query('DELETE FROM sessions WHERE user_id=$1', [id])
      await audit(
        q,
        req.actor.id,
        suspended === undefined ? 'admin.limit' : suspended ? 'admin.suspend' : 'admin.enable',
        id,
      )
    })
    return { ok: true }
  })
  app.post(path + '/workspaces/:id/stop', { preHandler: requireAdmin }, async (req) => {
    z.object({ confirm: z.literal('STOP') })
      .strict()
      .parse(req.body)
    const id = target(req)
    const w = (
      await db.query<{ user_id: string }>(
        'SELECT user_id FROM workspaces WHERE id=$1 AND runtime=$2',
        [id, cfg.RUNTIME],
      )
    ).rows[0]
    if (!w) throw new Fault(404, 'Unknown workspace')
    await audit(db, req.actor.id, 'admin.stop_requested', id)
    await manager.operate(w.user_id, id, 'stop', undefined, false, req.actor.id)
    return { ok: true }
  })
  for (const action of ['metrics', 'devcontainer']) {
    app.get('/api/v1/workspaces/:id/' + action, async (req) => {
      const w = await manager.owned(req.actor.id, target(req))
      return rt.compute(w.id, '/' + action)
    })
  }
}
