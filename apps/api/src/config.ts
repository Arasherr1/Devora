import { z } from 'zod'
const flag = z
  .enum(['true', 'false'])
  .default('false')
  .transform((v) => v === 'true')
const schema = z.object({
  NODE_ENV: z.enum(['test', 'development']).default('development'),
  STUDIO_ORIGIN: z.string().url().default('http://localhost:3000'),
  DATABASE_URL: z
    .string()
    .regex(/^postgres(ql)?:\/\//)
    .optional(),
  DATA_DIR: z.string().default('.devora/db'),
  ENABLE_LOCAL_AUTH: flag,
  ENABLE_MOCK_AI: flag,
  DEVORA_OLLAMA_MODE: z.enum(['chat', 'agent']).optional(),
  DEVORA_OLLAMA_PORT: z.coerce.number().int().min(1024).max(65535).optional(),
  DEVORA_OLLAMA_TOKEN: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  ENABLE_PREVIEW: flag,
  ENABLE_LSP: flag,
  LOCAL_PREVIEW_PORT: z.coerce.number().int().min(1024).max(65535).default(4200),
  RUNTIME: z.enum(['storage', 'docker']).default('storage'),
  COMPUTE_TOKEN: z.string().min(32).optional(),
  GITHUB_CLIENT_ID: z.string().min(1).optional(),
  GITHUB_CLIENT_SECRET: z.string().min(16).optional(),
  GITHUB_APP_ID: z
    .string()
    .regex(/^[1-9][0-9]*$/)
    .optional(),
  GITHUB_APP_SLUG: z
    .string()
    .regex(/^[a-z0-9-]+$/)
    .optional(),
  GITHUB_PRIVATE_KEY_FILE: z.string().min(1).optional(),
  GITHUB_WEBHOOK_SECRET: z.string().min(32).optional(),
  CAPACITY_STORAGE_MB: z.coerce.number().int().min(16).max(16777216).default(65536),
  CAPACITY_CORES: z.coerce.number().int().min(1).max(512).default(4),
  CAPACITY_MB: z.coerce.number().int().min(512).max(1048576).default(8192),
  IDLE_MINUTES: z.coerce.number().int().min(1).max(1440).default(30),
})
export function config(env: NodeJS.ProcessEnv) {
  const cfg = schema.parse(env)
  const local = [cfg.DEVORA_OLLAMA_MODE, cfg.DEVORA_OLLAMA_PORT, cfg.DEVORA_OLLAMA_TOKEN]
  if (
    local.some(Boolean) &&
    (!local.every(Boolean) ||
      cfg.ENABLE_MOCK_AI ||
      cfg.STUDIO_ORIGIN !== 'http://localhost:3000' ||
      cfg.RUNTIME !== 'storage' ||
      env.NODE_TLS_REJECT_UNAUTHORIZED === '0' ||
      env.NODE_USE_ENV_PROXY === '1')
  )
    throw new Error('Expected isolated local Ollama configuration without mock or proxy')
  const origin = new URL(cfg.STUDIO_ORIGIN)
  if (
    origin.origin !== cfg.STUDIO_ORIGIN ||
    (origin.protocol !== 'https:' &&
      !(origin.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(origin.hostname)))
  )
    throw new Error('Invalid Studio origin')
  if ((cfg.ENABLE_LOCAL_AUTH || cfg.ENABLE_PREVIEW) && origin.hostname !== 'localhost')
    throw new Error('Local features require localhost')
  if (!!cfg.GITHUB_CLIENT_ID !== !!cfg.GITHUB_CLIENT_SECRET)
    throw new Error('Incomplete OAuth configuration')
  if (cfg.RUNTIME === 'docker' && !cfg.COMPUTE_TOKEN)
    throw new Error('Docker requires compute credentials')
  const bundle = [
    cfg.GITHUB_APP_ID,
    cfg.GITHUB_APP_SLUG,
    cfg.GITHUB_PRIVATE_KEY_FILE,
    cfg.GITHUB_WEBHOOK_SECRET,
  ]
  if (bundle.some(Boolean) && (!bundle.every(Boolean) || !cfg.GITHUB_CLIENT_ID))
    throw new Error('Incomplete GitHub App configuration')
  return cfg
}
export type Config = ReturnType<typeof config>
export class Fault extends Error {
  constructor(
    public statusCode: number,
    message: string,
  ) {
    super(message)
  }
}
