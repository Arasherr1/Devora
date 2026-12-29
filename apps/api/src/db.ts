import { mkdir, readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
import pg from 'pg'

export interface Query {
  query<T = Record<string, unknown>>(sql: string, values?: unknown[]): Promise<{ rows: T[] }>
}
export interface Database extends Query {
  transaction<T>(fn: (db: Query) => Promise<T>): Promise<T>
  close(): Promise<void>
}

export async function connect(url?: string, path?: string): Promise<Database> {
  if (!url) {
    const db = new PGlite(path)
    await db.waitReady
    return {
      query: (sql, v) => db.query(sql, v),
      transaction: (fn) => db.transaction((tx) => fn({ query: (sql, v) => tx.query(sql, v) })),
      close: () => db.close(),
    }
  }
  const pool = new pg.Pool({ connectionString: url, max: 8, connectionTimeoutMillis: 5000 })
  const adapt = (client: pg.Pool | pg.PoolClient): Query => ({
    async query<T>(sql: string, v?: unknown[]) {
      const result = await client.query(sql, v)
      return { rows: result.rows as T[] }
    },
  })
  return {
    ...adapt(pool),
    close: () => pool.end(),
    async transaction(fn) {
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        const result = await fn(adapt(client))
        await client.query('COMMIT')
        return result
      } catch (err) {
        await client.query('ROLLBACK')
        throw err
      } finally {
        client.release()
      }
    },
  }
}

export async function migrate(url?: string, path?: string) {
  if (!url && path) await mkdir(path, { recursive: true, mode: 0o700 })
  const client = url ? new pg.Client({ connectionString: url }) : new PGlite(path)
  if (client instanceof pg.Client) await client.connect()
  const exec = async (sql: string) =>
    client instanceof pg.Client ? client.query(sql) : client.exec(sql)
  const query = async (sql: string, values: unknown[]) =>
    client instanceof pg.Client
      ? client.query(sql, values)
      : client.query<{ checksum: string }>(sql, values)
  try {
    await exec('BEGIN')
    if (client instanceof pg.Client) await client.query('SELECT pg_advisory_xact_lock(45198712)')
    await exec(
      'CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz DEFAULT now())',
    )
    for (const version of [
      'database/migrations/001_core.sql',
      'services/intelligence/schema.sql',
      'services/github/schema.sql',
      'database/migrations/002_snapshots.sql',
      'database/migrations/003_run_grants.sql',
    ]) {
      const sql = await readFile(new URL('../../../' + version, import.meta.url), 'utf8')
      const checksum = createHash('sha256').update(sql).digest('hex')
      const applied = (
        await query('SELECT checksum FROM schema_migrations WHERE version=$1', [version])
      ).rows[0]
      if (applied) {
        if (applied.checksum !== checksum) throw new Error('Migration drift: ' + version)
        continue
      }
      await exec(sql)
      await query('INSERT INTO schema_migrations(version,checksum) VALUES ($1,$2)', [
        version,
        checksum,
      ])
    }
    await exec('COMMIT')
  } catch (err) {
    await exec('ROLLBACK')
    throw err
  } finally {
    if (client instanceof pg.Client) await client.end()
    else await client.close()
  }
}
