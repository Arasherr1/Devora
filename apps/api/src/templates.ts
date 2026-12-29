import { z } from 'zod'
import { branch } from './runtime.ts'
export const createSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    profile: z.enum(['small', 'standard', 'large']).default('standard'),
    template: z
      .enum([
        'blank',
        'static',
        'node',
        'typescript',
        'python',
        'go',
        'rust',
        'fastapi',
        'next',
        'react',
      ])
      .default('blank'),
    repository: z
      .string()
      .max(255)
      .regex(/^https:\/\/github\.com\/[a-zA-Z0-9][a-zA-Z0-9-]{0,38}\/[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/)
      .optional(),
    branch: branch.optional(),
    repoId: z
      .string()
      .regex(/^[1-9][0-9]{0,18}$/)
      .optional(),
  })
  .strict()
export type Creation = z.infer<typeof createSchema>
export { templates } from '../../../packages/templates/sources.ts'
