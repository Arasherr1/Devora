import { config } from './config.ts'
import { connect, migrate } from './db.ts'
import { build } from './app.ts'
export async function start() {
  const cfg = config(process.env)
  await migrate(cfg.DATABASE_URL, cfg.DATA_DIR)
  const db = await connect(cfg.DATABASE_URL, cfg.DATA_DIR)
  const { app } = await build(cfg, db)
  await app.listen({ host: '127.0.0.1', port: 4100 })
  let closed = false
  const close = async () => {
    if (closed) return
    closed = true
    await app.close()
    await db.close()
  }
  process.once('SIGINT', close)
  process.once('SIGTERM', close)
  return close
}
if (import.meta.main) await start()
