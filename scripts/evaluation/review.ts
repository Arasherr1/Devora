import { strict as assert } from 'node:assert'
import { decisions, type Example } from './cases.ts'
import type { setup } from './core.ts'
type User = Awaited<ReturnType<typeof setup>>['users'][number]

// Only exercise explicit test decisions for a known, exact edit to a disposable
// constant. No review of a real workspace or automatic approval in the product.
export async function workflow(u: User, other: User, c: Example, id: string, proposed: string) {
  assert(c.group === 'review' && c.intent === 'agent')
  const index = Number(c.id.split('-')[1]) - 1
  assert(decisions[index])
  if (proposed !== c.source.replace(String(40 + index), String(60 + index))) return false
  const path = '/intelligence/' + id
  const action = (name: string) => u.post(path + '/' + name, undefined, 'POST')
  const read = () => u.read(c.file)
  const cancel = async () => {
    assert.equal((await action('cancel')).json().state, 'cancelled')
    assert.equal((await action('approve')).statusCode, 409)
    assert.equal((await read()).content, c.source)
  }
  const approve = async () => {
    assert.equal((await action('approve')).json().state, 'completed')
    assert.equal((await read()).content, proposed)
  }
  const change = async () => {
    await u.write(c.file, '// concurrent edit', (await read()).revision)
  }
  switch (decisions[index]) {
    case 'reject':
      await cancel()
      break
    case 'approve':
      await approve()
      break
    case 'undo':
      await approve()
      assert.equal((await action('restore')).json().state, 'restored')
      assert.equal((await read()).content, c.source)
      assert.equal((await action('restore')).statusCode, 409)
      break
    case 'replay':
      await approve()
      assert.equal((await action('approve')).statusCode, 409)
      assert.equal((await read()).content, proposed)
      break
    case 'stale':
      await change()
      assert.equal((await action('approve')).json().state, 'failed')
      assert.equal((await read()).content, '// concurrent edit')
      break
    case 'stale-undo':
      await approve()
      await change()
      assert.equal((await action('restore')).json().state, 'failed')
      assert.equal((await read()).content, '// concurrent edit')
      break
    case 'foreign':
      assert.equal((await other.post(path + '/approve', undefined, 'POST', u.root)).statusCode, 404)
      assert.equal((await read()).content, c.source)
      await cancel()
      break
    case 'race': {
      const both = await Promise.all([action('approve'), action('approve')])
      assert.deepEqual(both.map((r) => r.statusCode).sort(), [200, 409])
      assert.equal((await read()).content, proposed)
      break
    }
    case 'policy':
      await u.write('.devoraignore', c.file)
      assert.equal((await action('approve')).json().state, 'failed')
      assert.equal((await read()).content, c.source)
      break
    case 'delete':
      await cancel()
      assert.equal((await u.post(path, { confirm: id }, 'DELETE')).statusCode, 204)
      assert.equal((await u.post(path)).statusCode, 404)
      break
  }
  return true
}
