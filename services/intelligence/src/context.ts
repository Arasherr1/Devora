import ignore from 'ignore'
import type { ContextPage } from './contract.ts'
import { permitted, PolicyError, safePath, sourcePath } from './policy.ts'

export interface ContextReader {
  read(
    workspaceId: string,
    path: string,
  ): Promise<{ path: string; content: string; revision: string }>
  list(
    workspaceId: string,
    path: string,
    offset?: number,
  ): Promise<{
    entries: { path: string; name: string; kind: 'file' | 'directory' }[]
    nextOffset?: number
  }>
}

const unavailable = () => new PolicyError('This path is excluded from Intelligence context.')
const invalidRules = () => new PolicyError('Could not safely evaluate project ignore rules.')

// Do not cache this policy between requests or tenants. Re-evaluate for every proposed write.
export async function exclusions(
  reader: ContextReader,
  workspace: string,
  folder: string,
  signal?: AbortSignal,
) {
  if (folder && !safePath(folder)) throw unavailable()
  const rules: Array<(path: string) => boolean> = []
  const excluded = (path: string) => rules.some((matches) => matches(path))
  let remaining = 32768
  let prefix = ''
  async function load(dir: string) {
    for (const name of ['.gitignore', '.devoraignore']) {
      signal?.throwIfAborted()
      const path = dir + name
      let file
      try {
        file = await reader.read(workspace, path)
      } catch (e) {
        if (e && typeof e === 'object' && 'statusCode' in e && e.statusCode === 404) continue
        throw invalidRules()
      }
      remaining -= Buffer.byteLength(file.content)
      if (file.path !== path || remaining < 0 || file.content.includes('\0')) throw invalidRules()
      const lines = file.content.split(/\r?\n/)
      if (lines.length > 512 || lines.some((line) => line.length > 512)) throw invalidRules()
      const matcher = ignore().add(lines)
      // Separate rule sets make exclusions additive across folders and rule files.
      rules.push((candidate) => matcher.ignores(candidate.slice(dir.length)))
    }
  }
  await load(prefix)
  if (folder) {
    for (const part of folder.split('/')) {
      prefix += part + '/'
      if (excluded(prefix)) throw unavailable()
      await load(prefix)
    }
  }
  return excluded
}

export async function checkSource(
  reader: ContextReader,
  workspace: string,
  file: string,
  signal?: AbortSignal,
) {
  if (!sourcePath(file)) throw unavailable()
  const folder = file.split('/').slice(0, -1).join('/')
  const excluded = await exclusions(reader, workspace, folder, signal)
  if (excluded(file)) throw unavailable()
}

export async function browseContext(
  reader: ContextReader,
  workspace: string,
  path: string,
  offset = 0,
  signal?: AbortSignal,
): Promise<ContextPage> {
  const excluded = await exclusions(reader, workspace, path, signal)
  signal?.throwIfAborted()
  const { entries, nextOffset } = await reader.list(workspace, path, offset)
  const prefix = path ? path + '/' : ''
  const eligible: ContextPage['entries'] = []
  for (const entry of entries) {
    const directory = entry.kind === 'directory'
    if (
      entry.path !== prefix + entry.name ||
      entry.name.includes('/') ||
      !permitted(entry.name, 255) ||
      !(directory ? safePath(entry.path) : sourcePath(entry.path)) ||
      excluded(entry.path + (directory ? '/' : ''))
    )
      continue
    eligible.push({ name: entry.name, path: entry.path, kind: entry.kind })
  }
  // Storage pages contain up to 200 rows. Compute returns its own continuation.
  const next = nextOffset ?? (entries.length === 200 ? offset + 200 : 0)
  return { entries: eligible, nextOffset: next > offset && next <= 100000 ? next : null }
}
