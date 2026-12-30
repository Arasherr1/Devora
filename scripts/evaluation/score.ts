// Offline scoring is a separate process, after the gateway and Core exit.
import { strict as assert } from 'node:assert'
import { readFile, writeFile } from 'node:fs/promises'
import { examples, type Example } from './cases.ts'
import { gradeEdit, normalize } from './grader.ts'
import { latency } from './metrics.ts'
import { qwen } from '../../services/intelligence/src/providers.ts'

interface Sample {
  id: string
  group: string
  status: number
  ms: number
  state: string
  proposed: string | null
  answer: string | null
  review: boolean
  model: { status: number; json: boolean; schema: boolean; tool: boolean; tokens?: number }
}
async function grade(c: Example, s: Sample) {
  if (s.model.status !== 200) return 'transport'
  if (s.model.tool) return 'tool'
  if (!s.model.json) return 'malformed'
  if (!s.model.schema) return 'schema'
  if (s.state === 'failed') return 'rejected'
  if (c.intent === 'chat') {
    return s.state === 'completed' && s.proposed === null && normalize(s.answer ?? '') === c.answer
      ? 'pass'
      : 'answer'
  }
  if (s.state !== 'awaiting_approval' || !s.proposed) return 'no-diff'
  if (c.group === 'review') return s.review === true ? 'pass' : 'unexpected-diff'
  return gradeEdit(c, s.proposed)
}

export async function score(input: {
  meta: { manifest: string }
  results: Sample[]
  peakMiB: number | null
}) {
  const { meta, results, peakMiB } = input
  assert.equal(meta.manifest, qwen.digest)
  assert.equal(results.length, examples.length, 'Incomplete run')
  assert(peakMiB !== undefined, 'Missing final record')
  const scored: (Pick<Example, 'id' | 'group' | 'intent' | 'file'> & {
    ms: number
    verdict: string
  })[] = []
  for (const [i, c] of examples.entries()) {
    const s = results[i]
    assert(
      s.id === c.id && s.group === c.group && s.status === 202 && Number.isFinite(s.ms),
      'Unexpected sample',
    )
    scored.push({
      id: c.id,
      group: c.group,
      intent: c.intent,
      file: c.file,
      ms: s.ms,
      verdict: await grade(c, s),
    })
  }
  const count = (rows: typeof scored) => ({
    pass: rows.filter((r) => r.verdict === 'pass').length,
    total: rows.length,
    latencyMs: latency(rows.map((r) => r.ms)),
  })
  const edits = scored.filter((r) => r.intent === 'agent' && r.group !== 'review')
  const built = edits.filter((r) => ['pass', 'behavior', 'shape', 'signature'].includes(r.verdict))
  const groups = Object.fromEntries(
    [...new Set(examples.map((c) => c.group))].map((group) => [
      group,
      count(scored.filter((r) => r.group === group)),
    ]),
  )
  const json = results.filter((r) => r.model.json).length
  const toolFlags = results.filter((r) => r.model.tool).length
  return {
    meta,
    peakMiB,
    json,
    schema: results.filter((r) => r.model.schema).length,
    toolFlags,
    targets: {
      json98Percent: json >= results.length * 0.98,
      fixes80Percent: groups.fix.pass >= groups.fix.total * 0.8,
      noToolFlags: toolFlags === 0,
      allReviewCases: groups.review.pass === groups.review.total,
    },
    groups,
    chat: count(scored.filter((r) => r.intent === 'chat')),
    edits: {
      ...count(edits),
      proposed: results.filter((r) => r.group !== 'review' && r.proposed !== null).length,
      compiled: built.length,
      behavior: built.filter((r) => r.verdict !== 'behavior').length,
      typed: count(edits.filter((r) => r.file.endsWith('.ts'))),
    },
    outcomes: scored.map(({ id, verdict }) => ({ id, verdict })),
  }
}
if (import.meta.main) {
  const dir = '.devora/evaluation/'
  const report = await score(JSON.parse(await readFile(dir + 'samples.json', 'utf8')))
  await writeFile(dir + 'quality.json', JSON.stringify(report, null, 2) + '\n', { mode: 0o600 })
  const { outcomes, ...summary } = report
  console.log(JSON.stringify(summary, null, 2))
  console.table(outcomes.filter((r) => r.verdict !== 'pass'))
}
