// Nearest rank. Empty populations must never look like zero latency.
export function latency(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b)
  const rank = (q: number) => sorted[Math.ceil(sorted.length * q) - 1] ?? null
  return { count: values.length, p50: rank(0.5), p95: rank(0.95) }
}

type RequestResult = {
  status: number
  admitMs: number
  ms: number
  state: string
  correct: boolean
}
export function summarize(results: RequestResult[]) {
  const finished = results.filter((r) => r.state === 'completed' || r.state === 'awaiting_approval')
  return {
    submitted: results.length,
    accepted: results.filter((r) => r.status === 202).length,
    rejected429: results.filter((r) => r.status === 429).length,
    failed: results.filter((r) => r.state === 'failed').length,
    answered: finished.length,
    pendingReview: finished.filter((r) => r.state === 'awaiting_approval').length,
    correct: finished.filter((r) => r.correct).length,
    admissionMs: latency(results.map((r) => r.admitMs)),
    completionMs: latency(finished.map((r) => r.ms)),
  }
}
