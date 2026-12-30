import type { Task } from '@devora/intelligence/contract'
import { copy as t } from './copy'

export async function request(url: string, options: RequestInit = {}) {
  const r = await fetch(url, { ...options, cache: 'no-store', credentials: 'same-origin' })
  if (!r.ok) {
    if (r.status === 401) window.dispatchEvent(new Event('devora:expired'))
    throw new Error((await r.json().catch(() => null))?.error ?? t.network)
  }
  return r
}
export function message(error: unknown) {
  return error instanceof TypeError ? t.network : error instanceof Error ? error.message : t.network
}

// Each events response is bounded. Follow longer local generations without
// reposting the prompt or losing cancellation when the panel unmounts.
export async function follow(path: string, signal: AbortSignal, update: (next: Task) => void) {
  let last: Task
  do {
    signal.throwIfAborted()
    last = await snapshot(path, signal, update)
  } while (['queued', 'planning', 'executing', 'verifying'].includes(last.state))
  return last
}

async function snapshot(path: string, signal: AbortSignal, update: (next: Task) => void) {
  const response = await request(path + '/events', { signal })
  const reader = response.body?.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  if (reader) {
    while (!signal.aborted) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += value
      const lines = buffer.split('\n')
      buffer = lines.pop()!
      for (const line of lines) {
        if (line.trim() && !signal.aborted) update(JSON.parse(line) as Task)
      }
    }
  }
  signal.throwIfAborted()
  const last = (await (await request(path, { signal })).json()) as Task
  signal.throwIfAborted()
  update(last)
  return last
}
