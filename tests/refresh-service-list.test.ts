import { test } from 'node:test'
import assert from 'node:assert/strict'
import { refreshServiceList } from '../src/client/refresh-service-list.ts'

test('failed or malformed polls keep the previous list until a valid response clears the warning', async () => {
  const warnings: boolean[] = [], updates: number[] = []
  const poll = (read: () => Promise<unknown>) => refreshServiceList(read, new AbortController().signal,
    rows => updates.push(rows.length), failed => warnings.push(failed))
  await poll(async () => [])
  await poll(async () => { throw new Error('gateway/internal') })
  await poll(async () => [{}])
  assert.deepEqual(updates, [0])
  assert.deepEqual(warnings, [false, true, true])
  await poll(async () => [])
  assert.deepEqual(updates, [0, 0])
  assert.equal(warnings.at(-1), false)
})

test('a poll completing after the panel closes cannot change its list or warning', async () => {
  for (const fails of [false, true]) {
    const controller = new AbortController()
    await refreshServiceList(async () => {
      controller.abort()
      if (fails) throw new Error('aborted')
      return []
    }, controller.signal, () => assert.fail('unexpected rows'), () => assert.fail('unexpected warning'))
  }
})
