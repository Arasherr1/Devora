import { strict as assert } from 'node:assert'
import { examples } from './cases.ts'
import { workflow } from './review.ts'
import { metadata, monitor, save, setup } from './core.ts'

const meta = await metadata()
const client = await setup(4)
const { users, db, calls, close } = client
const results: unknown[] = []
const end = monitor()
try {
  assert.equal(examples.length, 100)
  for (const [i, c] of examples.entries()) {
    const u = users[i % users.length]
    await u.write(c.file, c.source)
    const before = await u.read(c.file)
    const { task, ...timing } = await u.submit(c.file, c.intent, c.prompt)
    assert(task)
    const metrics = calls.splice(0)
    assert.equal(metrics.length, 1)
    assert.deepEqual(await u.read(c.file), before, 'A file changed without a decision')
    const row = (
      await db.query<{ after_content: string | null }>(
        'SELECT after_content FROM intelligence_tasks WHERE id=$1',
        [task.id],
      )
    ).rows[0]
    const proposed = row.after_content
    let review = false
    if (c.intent === 'chat') {
      assert(!task.diff && proposed === null)
    } else if (proposed !== null) {
      assert(task.diff && task.state === 'awaiting_approval')
      if (c.group === 'review')
        review = await workflow(u, users[(i + 1) % users.length], c, task.id, proposed)
      if (!review) {
        const rejected = await u.post('/intelligence/' + task.id + '/cancel', undefined, 'POST')
        assert.equal(rejected.json().state, 'cancelled')
        assert.deepEqual(await u.read(c.file), before)
      }
    }
    assert.equal(calls.length, 0)
    const result = {
      id: c.id,
      group: c.group,
      ...timing,
      model: metrics[0],
      state: task.state,
      proposed,
      answer: c.intent === 'chat' ? task.output : null,
      review,
    }
    results.push(result)
    await save('samples.json', { meta, results })
    console.log(c.id, task.state, timing.ms, metrics[0].tokens, review ? 'review ok' : '')
  }
} finally {
  const peakMiB = end()
  await save('samples.json', { meta, peakMiB, results })
  await close()
}
