import { describe, expect, it } from 'vitest'
import { dirty, reconcile, supportedText, type Tab } from './editorState'

const saved: Tab = {
  path: 'index.ts',
  content: 'first',
  value: 'first',
  revision: 'a',
  generation: 0,
}
const remote = { path: saved.path, content: 'second', revision: 'b' }
const draft = { ...saved, value: 'local', conflict: true }

describe('editor synchronization', () => {
  it('accepts refreshed content in a clean tab and rejects stale refreshes', () => {
    const current = reconcile(saved, saved, remote, false)
    expect(current).toMatchObject({ ...remote, generation: 1, value: remote.content })
    expect(dirty(current)).toBe(false)
    expect(reconcile(current, saved, { ...remote, content: 'older' }, true)).toBe(current)
  })
  it('does not discard typing after a reload confirmation', () => {
    const edited = { ...draft, value: 'typing while reading' }
    expect(reconcile(edited, draft, remote, true)).toEqual(edited)
    expect(reconcile(draft, draft, remote, true)).toMatchObject({
      ...remote,
      value: remote.content,
    })
  })
  it('retains a pending conflict even after undo to the previous base', () => {
    const pending = reconcile(saved, draft, remote, false)
    expect(pending.conflict).toBe(true)
    expect(dirty(pending)).toBe(true)
  })
  it('adopts the acknowledged revision when content is identical', () => {
    const edited = { ...draft, value: remote.content }
    const current = reconcile(edited, edited, remote, false)
    expect(current).toMatchObject({ ...remote, generation: 0, conflict: false })
    expect(dirty(current)).toBe(false)
  })
  it('guards editor loads and saves by UTF-8 size', () => {
    expect(supportedText('A'.repeat(524288))).toBe(true)
    expect(supportedText('⚙'.repeat(175000))).toBe(false)
    expect(supportedText('binary\0')).toBe(false)
  })
})
