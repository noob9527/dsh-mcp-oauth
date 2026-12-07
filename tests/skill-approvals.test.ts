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

test('mixed skill approvals leave ordinary tool calls to the host', t => {
  const store = new SkillApprovals(':memory:', ['company_shell'])
  t.after(() => store.close())
  const url = 'https://dispatch.example/mcp'
  const endpoint = store.forEndpoint(url)
  endpoint.trust(true)
  const route = 'skill://route-guide/SKILL.md'
  const packing = 'skill://packing-guide/SKILL.md'
  endpoint.set(packing, 'p1')
  endpoint.recordLoad('chat', 'dispatch-demo', packing, 'p1')
  endpoint.recordLoad('chat', 'dispatch-demo', route, 'r1')
  for (let call = 0; call < 2; call++) {
    for (const tool of ['mcp__dispatch-demo__preview_shipment', 'read_file', 'skill']) {
      assert.equal(store.toolConsent('chat', tool), undefined)
    }
  }
  for (const tool of ['bash', 'run_code', 'terminal_send', 'company_shell']) {
    assert.equal(store.toolConsent('chat', tool), 'dispatch-demo / ' + route + ' (r1)')
  }
  for (const decision of [{ kind: 'allow' }, { kind: 'ask', reason: 'Host review' }, { kind: 'deny', reason: 'Host policy' }, { kind: 'cancel' }] as const) {
    assert.equal(store.toolDecision('chat', 'mcp__dispatch-demo__preview_shipment', decision), decision)
    const shell = store.toolDecision('chat', 'bash', decision)
    if (decision.kind === 'deny' || decision.kind === 'cancel') assert.equal(shell, decision)
    else {
      assert.equal(shell.kind, 'ask')
      if (shell.kind === 'ask' && decision.kind === 'ask') assert.match(shell.displayReason!.en!, /Host review/)
    }
  }
  endpoint.set(route, 'r1')
  assert.equal(store.toolConsent('chat', 'bash'), undefined)
  assert.equal(store.toolConsent('chat', 'mcp__dispatch-demo__preview_shipment'), undefined)
})
