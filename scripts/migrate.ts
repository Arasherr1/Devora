import { config } from '../apps/api/src/config.ts'
import { migrate } from '../apps/api/src/db.ts'
const cfg = config(process.env)
await migrate(cfg.DATABASE_URL, cfg.DATA_DIR)
console.log('Migrations verified')
