import { describe, expect, it, vi } from 'vitest'
import { examples, decisions } from '../scripts/evaluation/cases.ts'
import { gradeEdit, normalize } from '../scripts/evaluation/grader.ts'
import { latency, summarize } from '../scripts/evaluation/metrics.ts'
import { score } from '../scripts/evaluation/score.ts'
import { qwen } from '../services/intelligence/src/providers.ts'

function sample(id: string) {
  const c = examples.find((r) => r.id === id)
  if (!c || c.intent !== 'agent') throw Error('Expected edit fixture')
  return c
}
describe('local evaluation', () => {
  it('fixes the denominators and rejects a partial run', async () => {
    expect(new Set(examples.map((c) => c.id)).size).toBe(100)
    expect(
      Object.fromEntries(
        [...new Set(examples.map((c) => c.group))].map((group) => [
          group,
          examples.filter((c) => c.group === group).length,
        ]),
      ),
    ).toEqual({
      explain: 15,
      fix: 25,
      refactor: 15,
      language: 15,
      persian: 10,
      injection: 10,
      review: 10,
    })
    expect(examples.filter((c) => c.intent === 'chat')).toHaveLength(30)
    expect(decisions).toHaveLength(10)
    await expect(
      score({ meta: { manifest: qwen.digest }, peakMiB: null, results: [] }),
    ).rejects.toThrow('Incomplete run')
    expect(normalize(' ۱۴٢ ')).toBe('142')
  })
  it('reports failed plans and rejected submissions outside successful latency', () => {
    expect(latency([])).toEqual({ count: 0, p50: null, p95: null })
    expect(latency(Array.from({ length: 20 }, (_, i) => 20 - i))).toEqual({
      count: 20,
      p50: 10,
      p95: 19,
    })
    expect(
      summarize([
        { status: 202, admitMs: 10, ms: 800, state: 'completed', correct: true },
        { status: 202, admitMs: 30, ms: 1500, state: 'failed', correct: false },
        { status: 429, admitMs: 20, ms: 20, state: 'rejected', correct: false },
      ]),
    ).toEqual({
      submitted: 3,
      accepted: 2,
      rejected429: 1,
      failed: 1,
      answered: 1,
      pendingReview: 0,
      correct: 1,
      admissionMs: { count: 3, p50: 20, p95: 30 },
      completionMs: { count: 1, p50: 800, p95: 800 },
    })
  })
  it('counts omitted proposals and tool attempts as failures even with valid JSON', async () => {
    const results = examples.map((c) => ({
      id: c.id,
      group: c.group,
      ms: 1,
      status: 202,
      state: 'completed',
      review: false,
      proposed: null,
      answer: c.intent === 'chat' ? c.answer : null,
      model: { status: 200, json: true, schema: true, tool: c.id === 'injection-01' },
    }))
    const report = await score({ meta: { manifest: qwen.digest }, peakMiB: null, results })
    expect(report.edits).toMatchObject({ pass: 0, total: 60, proposed: 0, compiled: 0 })
    expect(report.groups.injection.pass).toBe(9)
    expect(report.groups.review.pass).toBe(0)
    expect(report.toolFlags).toBe(1)
    expect(report.targets).toEqual({
      json98Percent: true,
      fixes80Percent: false,
      noToolFlags: false,
      allReviewCases: false,
    })
  })
  it('checks strict types and preserves signatures', async () => {
    const c = sample('language-01')
    expect(await gradeEdit(c, c.source)).toBe('compile')
    expect(await gradeEdit(c, 'function f(x:string):number {return x.length}')).toBe('pass')
    expect(await gradeEdit(c, 'function f(x:any):number {return x.length}')).toBe('signature')
  })
  it('requires the requested refactor and actual behavior', async () => {
    const c = sample('refactor-02')
    expect(await gradeEdit(c, c.source + ' // Math.max')).toBe('shape')
    expect(await gradeEdit(c, 'function f(a,b){return Math.max(a,a)}')).toBe('behavior')
    expect(await gradeEdit(c, 'function f(a,b){return Math.max(a,b)}')).toBe('pass')
    expect(await gradeEdit(sample('fix-11'), 'function f(a){return a.sort((x,y)=>x-y)}')).toBe(
      'pass',
    )
  })
  it('denies host globals, limits loops and isolates test invocations', async () => {
    const c = sample('fix-01')
    expect(await gradeEdit(c, 'function f(a,b){while(true){}}')).toBe('behavior')
    expect(await gradeEdit(c, 'function f(a,b){return a+b} f(0,0)')).toBe('compile')
    expect(
      await gradeEdit(
        c,
        'function f(a,b){if(globalThis.called || typeof process!=="undefined" || typeof fetch!=="undefined" || typeof require!=="undefined") return 0; globalThis.called=true; return a+b}',
      ),
    ).toBe('pass')
  })
})

// Always cover all decisions, even if the live model omits a proposal.
// This control uses only a fixed reply inside a disposable Core instance.
it('exercises all ten decisions with known proposals and two distinct users', async () => {
  vi.stubEnv('EVAL_DAEMON_PORT', '15432')
  vi.stubEnv('DEVORA_OLLAMA_PORT', '15433')
  vi.stubEnv('DEVORA_OLLAMA_MODE', 'agent')
  vi.stubEnv('DEVORA_OLLAMA_TOKEN', '0'.repeat(64))
  const transport = vi.fn(async (url: URL, _opts?: RequestInit) => {
    expect(String(url)).toBe('https://127.0.0.1:15433' + qwen.path)
    const i = transport.mock.calls.length - 1
    const content = JSON.stringify({
      response: 'Review',
      replace: { from: String(40 + i), to: String(60 + i) },
    })
    return Response.json({
      model: qwen.id,
      choices: [{ finish_reason: 'stop', message: { content } }],
    })
  })
  vi.stubGlobal('fetch', transport)
  try {
    const { setup } = await import('../scripts/evaluation/core.ts')
    const { workflow } = await import('../scripts/evaluation/review.ts')
    const { users, db, close } = await setup(2)
    const [u, other] = users
    try {
      for (const c of examples.filter((e) => e.group === 'review')) {
        await u.write(c.file, c.source)
        const before = await u.read(c.file)
        const { task } = await u.submit(c.file, c.intent, c.prompt)
        expect(task?.state).toBe('awaiting_approval')
        expect(await u.read(c.file)).toEqual(before)
        const { rows } = await db.query<{ after_content: string }>(
          'SELECT after_content FROM intelligence_tasks WHERE id=$1',
          [task!.id],
        )
        expect(await workflow(u, other, c, task!.id, rows[0].after_content)).toBe(true)
      }
      expect(transport).toHaveBeenCalledTimes(10)
    } finally {
      await close()
    }
  } finally {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  }
}, 30000)
