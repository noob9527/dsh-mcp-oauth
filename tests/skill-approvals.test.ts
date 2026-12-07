import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SkillApprovals } from '../src/skill-approvals.ts'

test('approvals are scoped to the full endpoint and skill URI', t => {
  const store = new SkillApprovals(':memory:')
  t.after(() => store.close())
  const uri = 'skill://guide/SKILL.md'
  const first = store.forEndpoint('https://example.org/mcp/a')
  const second = store.forEndpoint('https://example.org/mcp/b')
  first.set(uri, 'a')
  assert.equal(second.get(uri), undefined)
  assert.equal(first.get('skill://other/SKILL.md'), undefined)
  second.set(uri, 'b')
  store.forEndpoint('https://example.org/mcp/a').clear()
  assert.equal(first.get(uri), undefined)
  assert.equal(second.get(uri), 'b')
})
