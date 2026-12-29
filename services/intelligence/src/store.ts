import { randomUUID } from 'node:crypto'
import { createTwoFilesPatch } from 'diff'
import type { Activity, NewTask, State, Summary, Task } from './contract.ts'
import { limits, reserve } from './policy.ts'

export interface Database {
  query(sql: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>
}

interface RecordRow {
  id: string
  file_path: string | null
  created_at: Date | string
  model: string
  mode: NewTask['mode']
  intent: NewTask['intent']
  prompt: string
  state: State
  activity: Activity[]
  output: string
  units: number
  before_content: string | null
  after_content: string | null
  revision_before: string | null
  revision_after: string | null
}

function event(state: State, detail: string) {
  return JSON.stringify([{ state, detail, at: new Date().toISOString() }])
}

function summary(row: RecordRow): Summary {
  return {
    id: row.id,
    file: row.file_path ?? undefined,
    created: new Date(row.created_at).toISOString(),
    model: row.model,
    mode: row.mode,
    intent: row.intent,
    prompt: row.prompt,
    state: row.state,
  }
}

export function details(row: RecordRow): Task {
  const patch =
    row.file_path && row.before_content !== null && row.after_content !== null
      ? createTwoFilesPatch(
          'a/' + row.file_path,
          'b/' + row.file_path,
          row.before_content,
          row.after_content,
          undefined,
          undefined,
          { context: 3, maxEditLength: 200 },
        )
      : null
  return {
    ...summary(row),
    activity: row.activity,
    output: row.output,
    diff: patch ?? null,
    canRestore: row.state === 'completed' && !!row.revision_after,
    units: row.units,
  }
}

const today = "(now() AT TIME ZONE 'UTC')::date"
const active = "created_at > now()-interval '24 hours'"

export async function sweep(db: Database) {
  await db.query(
    "DELETE FROM intelligence_tasks WHERE created_at < now()-interval '24 hours' AND updated_at < now()-interval '1 minute'",
  )
  await db.query(`DELETE FROM intelligence_usage WHERE day < ${today} - 30`)
  await db.query(
    `UPDATE intelligence_tasks SET slot=null,state='failed',updated_at=now(),activity=activity||$1::jsonb
    WHERE slot IS NOT NULL AND updated_at < now()-interval '2 minutes'`,
    [event('failed', 'Worker interrupted. Inspect your file before retrying.')],
  )
}

export function store(db: Database, user: string, workspace: string) {
  const scope = [user, workspace]
  const guard = 'user_id=$1 AND workspace_id=$2 AND id=$3'
  async function get(id: string) {
    const { rows } = await db.query(
      `SELECT * FROM intelligence_tasks WHERE ${guard} AND ${active}`,
      [...scope, id],
    )
    return rows[0] as unknown as RecordRow | undefined
  }
  return {
    get,
    async list() {
      const { rows } = await db.query(
        `SELECT id,file_path,created_at,mode,intent,prompt,state,model FROM intelligence_tasks
        WHERE user_id=$1 AND workspace_id=$2 AND ${active} ORDER BY created_at DESC LIMIT 25`,
        scope,
      )
      const { rows: budget } = await db.query(
        `SELECT units FROM intelligence_usage WHERE user_id=$1 AND day=${today}`,
        [user],
      )
      return {
        tasks: rows.map((r) => summary(r as unknown as RecordRow)),
        budget: { used: Number(budget[0]?.units ?? 0), limit: limits.daily },
      }
    },
    async admit(request: NewTask, model: string) {
      const id = randomUUID()
      // Usage reservation rolls back if a slot or per-user concurrency constraint fails.
      const { rows } = await db.query(
        `
        WITH budget AS (
          INSERT INTO intelligence_usage(user_id,day,requests,units) VALUES ($1,${today},1,$9)
          ON CONFLICT (user_id,day) DO UPDATE SET requests=intelligence_usage.requests+1,units=intelligence_usage.units+$9
          WHERE intelligence_usage.requests < $10 AND intelligence_usage.units+$9 <= $11
          RETURNING user_id
        )
        INSERT INTO intelligence_tasks(user_id,workspace_id,id,mode,intent,prompt,file_path,model,state,activity,units,slot)
        SELECT user_id,$2,$3,$4,$5,$6,$7,$8,'queued',$12::jsonb,$9,
          COALESCE((SELECT n FROM generate_series(1,10) AS n WHERE NOT EXISTS
            (SELECT 1 FROM intelligence_tasks WHERE slot=n) ORDER BY random() LIMIT 1),1)
        FROM budget RETURNING *`,
        [
          ...scope,
          id,
          request.mode,
          request.intent,
          request.prompt,
          request.file ?? null,
          model,
          reserve,
          limits.requests,
          limits.daily,
          event('queued', 'Reserved a worker and usage budget.'),
        ],
      )
      return rows[0] as unknown as RecordRow | undefined
    },
    async plan(id: string) {
      return (
        (
          await db.query(
            `UPDATE intelligence_tasks SET state='planning', updated_at=now(),activity=activity||$4::jsonb
        WHERE ${guard} AND state='queued' RETURNING id`,
            [
              ...scope,
              id,
              event(
                'planning',
                'Inspect saved context, validate the response and check any proposed patch.',
              ),
            ],
          )
        ).rows.length > 0
      )
    },
    async finish(
      id: string,
      output: string,
      units: number,
      checkpoint?: { before: string; after: string; revision: string },
    ) {
      const state = checkpoint ? 'awaiting_approval' : 'completed'
      const activity = checkpoint
        ? event('awaiting_approval', 'Exact match verified. Review the diff before writing.')
        : event('completed', 'Read-only result validated. No files changed.')
      await db.query(
        `WITH settled AS (
        UPDATE intelligence_tasks SET state=$4,activity=activity||$5::jsonb,output=$6,units=$7,slot=null,
        before_content=$8,after_content=$9,revision_before=$10,updated_at=now()
        WHERE ${guard} AND state='planning' RETURNING (created_at AT TIME ZONE 'UTC')::date AS day
      )
      UPDATE intelligence_usage SET units=units-($11::integer-$7::integer)
      FROM settled WHERE user_id=$1 AND intelligence_usage.day=settled.day`,
        [
          ...scope,
          id,
          state,
          activity,
          output,
          units,
          checkpoint?.before ?? null,
          checkpoint?.after ?? null,
          checkpoint?.revision ?? null,
          reserve,
        ],
      )
    },
    async forget(id: string) {
      // Keep daily metering independent of task retention. Never erase a live write claim.
      const { rows } = await db.query(
        `WITH removed AS (
          DELETE FROM intelligence_tasks WHERE ${guard} AND ${active} AND slot IS NULL
          AND state IN ('completed','restored','cancelled','failed') RETURNING user_id,id
        )
        INSERT INTO audit(actor,action,target)
        SELECT user_id,'intelligence.task.deleted',id FROM removed RETURNING target`,
        [...scope, id],
      )
      return rows.length === 1
    },
    async cancel(id: string, message = 'Stopped. No file changes applied.') {
      return (
        (
          await db.query(
            `UPDATE intelligence_tasks SET state='cancelled',slot=null,activity=activity||$4::jsonb,
        before_content=null,after_content=null,updated_at=now()
        WHERE ${guard} AND state IN ('queued','planning','awaiting_approval') RETURNING id`,
            [...scope, id, event('cancelled', message)],
          )
        ).rows.length > 0
      )
    },
    async fail(id: string, detail: string) {
      await db.query(
        `UPDATE intelligence_tasks SET state='failed',slot=null,activity=activity||$4::jsonb,updated_at=now()
        WHERE ${guard} AND state IN ('queued','planning','executing','verifying')`,
        [...scope, id, event('failed', detail)],
      )
    },
    async claim(id: string, restore: boolean) {
      // Claim atomically before the first write. Concurrent approvals cannot both succeed.
      const { rows } = await db.query(
        `
        WITH claimed AS (
        UPDATE intelligence_tasks SET state='executing',activity=activity||$4::jsonb,updated_at=now(),
        slot=COALESCE((SELECT n FROM generate_series(1,10) AS n WHERE NOT EXISTS
            (SELECT 1 FROM intelligence_tasks WHERE slot=n) ORDER BY random() LIMIT 1),1)
        WHERE ${guard} AND state=$5 AND ${active} AND intent='agent'
        AND before_content IS NOT NULL AND after_content IS NOT NULL AND revision_before IS NOT NULL
        AND (NOT $6::boolean OR revision_after IS NOT NULL)
        RETURNING *
        ), logged AS (
          INSERT INTO audit(actor,action,target)
          SELECT user_id,CASE WHEN $6::boolean THEN 'intelligence.restore.approved'
            ELSE 'intelligence.edit.approved' END,id FROM claimed
        )
        SELECT * FROM claimed`,
        [
          ...scope,
          id,
          event(
            'executing',
            restore
              ? 'Restore approved. Check revision and write checkpoint.'
              : 'Edit approved. Check revision and write patch.',
          ),
          restore ? 'completed' : 'awaiting_approval',
          restore,
        ],
      )
      return rows[0] as unknown as RecordRow | undefined
    },
    async verify(id: string) {
      return (
        (
          await db.query(
            `UPDATE intelligence_tasks SET state='verifying',activity=activity||$4::jsonb,updated_at=now()
        WHERE ${guard} AND state='executing' RETURNING id`,
            [
              ...scope,
              id,
              event('verifying', 'Read back the file and compare the exact contents.'),
            ],
          )
        ).rows.length > 0
      )
    },
    async complete(id: string, revision: string, restore: boolean) {
      const state = restore ? 'restored' : 'completed'
      await db.query(
        `WITH verified AS (
          UPDATE intelligence_tasks SET state=$4,activity=activity||$5::jsonb,updated_at=now(),slot=null,
          revision_after=$6 WHERE ${guard} AND state='verifying' RETURNING user_id,state,id
        )
        INSERT INTO audit(actor,action,target)
        SELECT user_id,CASE WHEN state='restored' THEN 'intelligence.restore.verified'
          ELSE 'intelligence.edit.verified' END,id FROM verified`,
        [
          ...scope,
          id,
          state,
          event(state, restore ? 'Checkpoint restored and verified.' : 'Saved contents verified.'),
          revision,
        ],
      )
    },
  }
}
export type Store = ReturnType<typeof store>
