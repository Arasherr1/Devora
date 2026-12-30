import { z } from 'zod'

export const limits = {
  prompt: 2048,
  input: 16384,
  output: 4096,
  daily: 300000,
  requests: 100,
  timeout: 15000,
  inferenceTimeout: 105_000,
} as const
// Conservative, model-independent estimate. One unit per UTF-8 byte.
export const reserve = limits.prompt + limits.input + limits.output

const forbidden =
  /(?:^|[/.\-_])(?:env|secrets?|credentials?|tokens?|auth|private|passwords?|id_rsa|id_ed25519|vendor|node_modules|dist|build)(?:[/.\-_]|$)/i
const secret =
  /-----BEGIN [\w ]*PRIVATE KEY-----|(?:gh[pousr]_|github_pat_|sk-|AKIA)[a-z0-9_-]{10,}|(?:token|secret|password|api[_-]?key)\s*["']?\s*[:=]\s*["']?[^\s]{4,}|:\/\/[^/\s]+:[^/\s]+@/i

export function safePath(path: string): boolean {
  return (
    path.length <= 384 &&
    path.split('/').length <= 10 &&
    !secret.test(path) &&
    path
      .split('/')
      .every(
        (part) =>
          /^[\p{Letter}\p{Number}_][\p{Letter}\p{Number} ._@-]*$/u.test(part) &&
          !part.endsWith(' '),
      ) &&
    !forbidden.test(path)
  )
}

export function sourcePath(path: string) {
  return (
    safePath(path) &&
    /\.(?:[cm]?[jt]sx?|go|py|rs|html|css|json|md|txt|java|rb|cpp|c|h|swift|kt)$/i.test(path)
  )
}

export function permitted(text: string, max: number) {
  return (
    !text.includes('\0') &&
    !/[\u202a-\u202e\u2066-\u2069]/u.test(text) &&
    !secret.test(text) &&
    Buffer.byteLength(text) <= max
  )
}

export const requestSchema = z
  .object({
    intent: z.enum(['chat', 'agent']),
    mode: z.enum(['auto', 'fast', 'pro', 'private', 'byok']),
    prompt: z
      .string()
      .trim()
      .min(1)
      .max(limits.prompt)
      .refine((s) => permitted(s, limits.prompt)),
    file: z.string().max(384).refine(sourcePath),
    offlineOnly: z.literal(true).optional(),
  })
  .strict()
  .partial({ file: true })
  .refine((r) => r.intent === 'chat' || !!r.file)

export class PolicyError extends Error {}

export const proposalSchema = z
  .object({
    response: z.string().min(1).max(limits.output),
    replace: z
      .object({ from: z.string().min(1), to: z.string() })
      .strict()
      .optional(),
  })
  .strict()

export function checkProposal(value: unknown, source?: string) {
  const proposal = proposalSchema.safeParse(value)
  if (!proposal.success || !permitted(JSON.stringify(proposal.data), limits.output))
    throw new PolicyError('Unsafe or oversized model output. No changes applied.')
  const { response, replace } = proposal.data
  if (!permitted(response, limits.output))
    throw new PolicyError('Response contained sensitive content.')
  if (!replace) return { response }
  if (replace.from.split(/\r?\n/).length + replace.to.split(/\r?\n/).length > 180)
    throw new PolicyError('Replacement exceeds review size.')
  if (
    !source ||
    source.indexOf(replace.from) < 0 ||
    source.indexOf(replace.from) !== source.lastIndexOf(replace.from)
  )
    throw new PolicyError('A replacement needs one exact match in the selected file.')
  const next = source.replace(replace.from, () => replace.to)
  if (!next.trim() || next === source || !permitted(next, limits.input))
    throw new PolicyError('Empty, unsafe or unchanged patch. No changes applied.')
  return { response, next }
}
