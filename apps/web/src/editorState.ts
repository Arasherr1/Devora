import type { Source } from './api'

export type Tab = Source & { value: string; generation: number; conflict?: boolean }
export const dirty = (f: Tab) => f.value !== f.content || !!f.conflict
export const supportedText = (s: string) =>
  typeof s === 'string' && !s.includes('\0') && new Blob([s]).size <= 524288

// A reload only discards the exact draft the user confirmed. Any typing while
// the read was in flight is newer intent and must survive the response.
export function reconcile(tab: Tab, previous: Tab, remote: Source, reload: boolean): Tab {
  if (
    tab.path !== previous.path ||
    tab.revision !== previous.revision ||
    tab.generation !== previous.generation ||
    (!reload && tab.revision === remote.revision)
  )
    return tab
  if (tab.value === remote.content) {
    // A write may have reached the server even if its acknowledgement was lost.
    return { ...tab, content: remote.content, revision: remote.revision, conflict: false }
  }
  if (tab.value !== previous.value || (dirty(tab) && !reload)) return { ...tab, conflict: true }
  return { ...remote, value: remote.content, generation: tab.generation + 1 }
}
