import assert from 'node:assert/strict'
import { test } from 'node:test'
import { previewContents, previewText, resourceLinks } from '../src/preview.ts'
import { SkillApprovals } from '../src/skill-approvals.ts'

test('only MCP link blocks contribute preview actions', () => {
  const link = { type: 'resource_link', uri: 'memo://docs/42', name: 'Report' }
  assert.deepEqual(resourceLinks({ content: [
    { type: 'text', text: 'Resource link: ' + JSON.stringify(link) },
    { ...link, uri: null }, { type: 'resource', resource: link }, link,
  ] }), [link])
})

test('text previews preserve multiple parts, Markdown and exact JSON values', () => {
  const parts = [{ text: '# Title', mimeType: 'text/markdown' }, { text: 'last line' }]
  assert.deepEqual(previewContents.parse(parts), parts)
  assert(!previewContents.safeParse([...parts, { blob: 'AQID' }]).success)
  assert.deepEqual(previewText('# Title', 'text/markdown; charset=utf-8'), { markdown: true, text: '# Title' })
  assert.equal(previewText('<script>', 'text/html').markdown, false)
  assert.equal(previewText('{"x":1}', 'application/json').text, '{\n  "x": 1\n}')
  for (const raw of ['{', '{"id":9007199254740993}', '{"x":1,"x":2}']) assert.equal(previewText(raw, 'application/json').text, raw)
})

test('a link from another server or previous endpoint cannot authorize preview', t => {
  const store = new SkillApprovals(':memory:')
  t.after(() => store.close())
  const a = store.forEndpoint('https://example.org/a')
  const b = store.forEndpoint('https://example.org/b')
  a.recordLink('chat', 'call', 'one', 'memo://docs/42')
  assert(a.hasLink('chat', 'call', 'one', 'memo://docs/42'))
  assert(!a.hasLink('chat', 'call', 'two', 'memo://docs/42'))
  assert(!b.hasLink('chat', 'call', 'one', 'memo://docs/42'))
})
