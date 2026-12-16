/** Public tool bridge behavior against real HTTP OAuth/MCP fixtures. */
import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import Resources from '@deepseek-ai/dsh-mcp-resources'
import { createMcpHandler, McpServer, ResourceTemplate } from '@modelcontextprotocol/server'
import { z } from 'zod'
import { Context } from '@deepseek-ai/cordis'
import { type ToolRunContext } from '@deepseek-ai/dsh-tools'
import { mountTools } from './tool-host.ts'
import { Provider } from '../src/provider.ts'
import { SkillApprovals } from '../src/skill-approvals.ts'
import { Connection } from '../src/connection.ts'
import { serverSchema, type ServerStatus, type ServerConfig } from '../src/config.ts'
import { reserveCallback } from './callback-reservation.ts'
import { metadataHost } from './cimd-document.ts'
import { fixture, approve } from './fixture.ts'

function gate() {
  let resolve!: () => void
  const promise = new Promise<void>(done => { resolve = done })
  return { promise, resolve }
}
async function until(predicate: () => boolean, message = 'Condition not reached') {
  const deadline = Date.now() + 5000
  while (!predicate()) { if (Date.now() > deadline) throw new Error(message); await delay(10) }
}
function toolContext(name: string, args: Record<string, unknown>, signal: AbortSignal): ToolRunContext {
  const callId = 'test-call' as ToolRunContext['callId']
  return { name, arguments: args, signal, callId, rootCallId: callId, token: Symbol() as ToolRunContext['token'], deferContext() {}, concludeTurn() {} }
}
async function setup(t: TestContext, overrides: Partial<ServerConfig> = {}, shared?: Context, mcpFetch?: (request: Request) => Promise<Response>) {
  const callback = await reserveCallback(t)
  const metadata = await metadataHost(callback.url); t.after(() => metadata.close())
  const server = await fixture({ cimd: metadata, mcpFetch }); t.after(() => server.close())
  const ctx = shared ?? new Context()
  if (!shared) { await mountTools(ctx); t.after(() => ctx.fiber.dispose()) }
  let saved: unknown
  const config = serverSchema.parse({ id: 'bridge', label: 'Bridge', url: server.origin + '/mcp', mode: 'cimd', metadataUrl: metadata.url, redirectUrl: callback.url, reconnectMaxDelayMs: 100, reconnectAttempts: 2, ...overrides })
  const provider = new Provider(config, { read: async () => saved, write: async value => { saved = structuredClone(value) } }, callback.receive, server.now)
  let approval: Promise<void> | undefined
  if (config.authMode === 'bearer') await provider.setBearerToken(server.issueBearerToken())
  else { await provider.login(new AbortController().signal, url => { approval = approve(url) }); await approval }
  const status: ServerStatus = { config, authentication: 'authorized', connection: 'disconnected', toolCount: 0, error: '', authorizationUrl: '' }
  const approvals = new SkillApprovals(':memory:')
  const connection = new Connection(ctx, provider, status, approvals.forEndpoint(config.url))
  t.after(async () => { await connection.close(); await provider.stop(); approvals.close() })
  const execute = async (name: string, args: Record<string, unknown> = {}, signal = new AbortController().signal) => {
    const definition = ctx.tools.get(name)
    assert(definition, `Tool unavailable: ${name}`)
    return definition.execute(args, toolContext(name, args, signal))
  }
  const invoke = (raw: string, args?: Record<string, unknown>, signal?: AbortSignal) => execute(`mcp__${config.id}__${raw}`, args, signal)
  return { server, ctx, provider, status, connection, approvals, invoke, execute, saved: () => saved }
}
test('Bearer requests discover tools, receive catalog updates and stop after a rejected call', async t => {
  const f = await setup(t, { authMode: 'bearer' })
  await f.connection.connect()
  assert.match(JSON.stringify(await f.invoke('search', { query: 'bearer acceptance' })), /bearer acceptance/)
  await until(() => f.server.streamCount > 0)
  f.server.setTools(['search', 'echo'])
  await until(() => !!f.ctx.tools.get('mcp__bridge__echo'))
  assert.match(JSON.stringify(await f.invoke('echo', { message: 'catalog updated' })), /catalog updated/)
  f.server.state.rejectTokens = true
  await assert.rejects(f.invoke('search'), { code: 'MCP_BEARER_TOKEN_REQUIRED' })
  assert.equal(f.status.authentication, 'required')
  assert.equal(f.status.toolCount, 0)
  assert.equal(f.server.state.calls, 2)
  assert.equal(f.server.state.rejectedRequests, 1)
  assert.equal(f.server.state.authorizations, 0)
  assert.equal(f.server.state.refreshRequests, 0)
})

test('Bearer insufficient scope permits later authorized tool calls on the same connection', async t => {
  const handler = createMcpHandler(() => {
    const server = new McpServer({ name: 'scope-test', version: '1' })
    server.registerTool('search', { inputSchema: z.object({}) }, () => ({ content: [{ type: 'text', text: 'allowed' }] }))
    return server
  })
  t.after(() => handler.close())
  let deny = true
  const f = await setup(t, { authMode: 'bearer' }, undefined, async request => {
    if (deny && request.headers.get('mcp-method') === 'tools/call') {
      return new Response(null, { status: 403, headers: { 'WWW-Authenticate': 'Bearer error="insufficient_scope", scope="search"' } })
    }
    return handler.fetch(request)
  })
  await f.connection.connect()
  await assert.rejects(f.invoke('search'), { code: 'MCP_BEARER_FORBIDDEN' })
  assert.equal(f.status.authentication, 'authorized')
  assert.equal(f.status.connection, 'connected')
  deny = false
  assert.match(JSON.stringify(await f.invoke('search')), /allowed/)
  assert.equal(f.server.state.refreshRequests, 0)
})

test('CIMD bridge: one early 401 refreshes once and executes once', async t => {
  const f = await setup(t); await f.connection.connect(); f.server.state.rejectOnce = true
  assert.match(JSON.stringify(await f.invoke('search', { query: '401' })), /document-1/)
  assert.equal(f.server.state.refreshes, 1); assert.equal(f.server.state.calls, 1)
})
test('CIMD bridge: repeated 401 withdraws tools and requires sign-in', async t => {
  const f = await setup(t); await f.connection.connect(); f.server.state.rejectTokens = true
  await assert.rejects(f.invoke('search'), { code: 'OAUTH_LOGIN_REQUIRED' })
  assert.equal(f.server.state.refreshes, 1); assert.equal(f.server.state.calls, 0)
  assert.equal(f.status.authentication, 'required'); assert.equal(f.status.toolCount, 0)
})
test('CIMD bridge: revoked refresh becomes sign-in required, without interactive retry', async t => {
  const f = await setup(t); await f.connection.connect()
  f.server.advanceTime(3_600_001); f.server.state.refreshFails = true
  await assert.rejects(f.invoke('search'), { code: 'OAUTH_LOGIN_REQUIRED' })
  assert.equal(f.status.authentication, 'required'); assert.equal(f.status.error, 'OAUTH_LOGIN_REQUIRED')
  assert.equal(f.status.toolCount, 0); assert.equal(f.server.state.authorizations, 1); assert.equal(f.server.state.calls, 0)
})
test('CIMD bridge: lost response reports unknown outcome, reconnects without replay', async t => {
  const f = await setup(t); await f.connection.connect(); f.server.state.dropCalls = true
  await assert.rejects(f.invoke('search'), { code: 'MCP_CALL_OUTCOME_UNKNOWN' })
  f.server.state.dropCalls = false
  await until(() => f.server.state.initializations === 2 && f.status.connection === 'connected')
  assert.equal(f.server.state.calls, 1)
  await f.invoke('search'); assert.equal(f.server.state.calls, 2)
})
test('CIMD bridge: timeout is unknown and sends no second tools/call', async t => {
  const f = await setup(t, { toolTimeoutMs: 100 }); await f.connection.connect()
  await assert.rejects(f.invoke('delayed_echo', { message: 'late', delayMs: 2000 }), { code: 'MCP_CALL_OUTCOME_UNKNOWN' })
  assert.equal(f.server.state.calls, 1)
})
test('CIMD bridge: cancellation reaches MCP and does not replay', async t => {
  const f = await setup(t); await f.connection.connect()
  const gate = f.server.holdCalls(); t.after(gate.release)
  const controller = new AbortController()
  const pending = f.invoke('delayed_echo', { message: 'cancel', delayMs: 2000 }, controller.signal)
  const rejected = assert.rejects(pending, { name: 'AbortError' })
  await gate.received; controller.abort(); gate.release(); await rejected
  await until(() => f.server.state.cancellations === 1)
  assert.equal(f.server.state.calls, 1)
  await until(() => !!f.server.callEvents[0]?.cancelledAt)
  assert.equal(f.server.callEvents[0]?.completedAt, undefined)
})
test('CIMD bridge: list change removes old tools; duplicates do not partially register', async t => {
  const f = await setup(t); await f.connection.connect()
  await until(() => f.server.streamCount > 0, 'MCP notification stream did not open')
  assert.equal(f.server.state.discoveries, 1)
  assert.equal(f.server.state.initializations, 1)
  f.server.setTools(['replacement'])
  await until(() => !!f.ctx.tools.get('mcp__bridge__replacement'))
  assert.equal(f.ctx.tools.get('mcp__bridge__search'), undefined); assert.equal(f.status.toolCount, 1)
  f.server.setTools(['duplicate', 'duplicate'])
  await until(() => !!f.status.error)
  assert.equal(f.ctx.tools.get('mcp__bridge__duplicate'), undefined)
})
test('modern subscription refreshes the description and required input of an existing tool', async t => {
  let field = 'before'
  const handler = createMcpHandler(() => {
    const server = new McpServer({ name: 'modern', version: '1' })
    server.registerTool('search', { description: field, inputSchema: z.object({ [field]: z.string() }) },
      () => ({ content: [] }))
    return server
  })
  t.after(() => handler.close())
  const methods: string[] = []
  const f = await setup(t, {}, undefined, async request => {
    methods.push(request.headers.get('mcp-method') ?? request.method)
    return handler.fetch(request)
  })
  await f.connection.connect()
  const tool = () => f.ctx.tools.get('mcp__bridge__search')
  assert.equal(tool()?.description, 'before')
  assert.deepEqual(tool()?.parameters.required, ['before'])
  field = 'after'
  await handler.notify.toolsChanged()
  await until(() => tool()?.description === 'after')
  assert.equal(f.status.toolUpdates?.state, 'active')
  assert.equal(f.status.toolUpdates.count, 1)
  assert.ok(f.status.toolUpdates.lastNotification)
  assert.ok(f.status.toolUpdates.lastSync! >= f.status.toolUpdates.lastNotification)
  assert.deepEqual(tool()?.parameters.required, ['after'])
  assert.deepEqual(methods, ['server/discover', 'subscriptions/listen', 'tools/list', 'tools/list'])
})
for (const shutdown of ['graceful', 'TCP disconnect']) {
  test(`modern tools resubscribe and refresh after ${shutdown}`, async t => {
    let field = 'original'
    const newPod = () => createMcpHandler(() => {
      const server = new McpServer({ name: 'modern', version: '1' })
      server.registerTool('search', { description: field, inputSchema: z.object({ [field]: z.string() }) },
        () => ({ content: [] }))
      server.registerTool('echo', { inputSchema: z.object({}) }, () => ({ content: [{ type: 'text', text: 'ok' }] }))
      return server
    })
    let pod = newPod()
    t.after(() => pod.close())
    const methods: string[] = []
    const callStarted = gate()
    const releaseCall = gate()
    const releaseListen = gate()
    t.after(() => { releaseCall.resolve(); releaseListen.resolve() })
    const f = await setup(t, {}, undefined, async request => {
      const method = request.headers.get('mcp-method') ?? request.method
      methods.push(method)
      if (method === 'tools/call' && methods.filter(value => value === method).length === 1) {
        callStarted.resolve()
        await releaseCall.promise
      }
      if (method === 'subscriptions/listen' && methods.includes('tools/list')) await releaseListen.promise
      return pod.fetch(request)
    })
    await f.connection.connect()
    const tool = () => f.ctx.tools.get('mcp__bridge__search')
    assert.deepEqual(tool()?.parameters.required, ['original'])

    const inFlight = f.invoke('echo')
    // Attach a rejection handler before deliberately cutting the stream.
    const result = Promise.allSettled([inFlight])
    await callStarted.promise
    const previous = pod
    field = 'restarted'
    pod = newPod()
    if (shutdown === 'TCP disconnect') f.server.disconnectSubscription()
    await previous.close()

    await until(() => methods.filter(method => method === 'subscriptions/listen').length === 2)
    assert.equal(f.status.connection, 'connected')
    assert.equal(f.status.error, 'MCP_TOOL_CATALOG_STALE')
    assert.deepEqual(tool()?.parameters.required, ['original'])
    assert.match(JSON.stringify(await f.invoke('echo')), /"ok"/)
    releaseCall.resolve()
    const [completed] = await result
    assert.equal(completed.status, 'fulfilled')
    assert.match(JSON.stringify(completed), /"ok"/)
    releaseListen.resolve()

    await until(() => f.status.connection === 'connected' && tool()?.description === 'restarted')
    assert.deepEqual(tool()?.parameters.required, ['restarted'])
    assert.equal(f.status.error, '')
    const exchanges = methods.filter(method => method !== 'tools/call')
    assert.deepEqual(exchanges, ['server/discover', 'subscriptions/listen', 'tools/list', 'subscriptions/listen', 'tools/list'])
    field = 'updated'
    await pod.notify.toolsChanged()
    await until(() => tool()?.description === 'updated')
    assert.deepEqual(tool()?.parameters.required, ['updated'])
    await f.connection.close()
    await delay(250)
    assert.equal(methods.filter(method => method === 'subscriptions/listen').length, 2)
  })
}

test('repeated modern subscription loss exhausts the reconnect budget', async t => {
  const pod = createMcpHandler(() => {
    const server = new McpServer({ name: 'modern', version: '1' })
    server.registerTool('search', { inputSchema: z.object({}) }, () => ({ content: [] }))
    return server
  })
  t.after(() => pod.close())
  let subscriptions = 0
  const f = await setup(t, { reconnectAttempts: 1, reconnectMaxDelayMs: 500 }, undefined, request => {
    if (request.headers.get('mcp-method') === 'subscriptions/listen') subscriptions++
    return pod.fetch(request)
  })
  await f.connection.connect()
  f.server.disconnectSubscription()
  await until(() => subscriptions === 2 && !f.status.error)
  f.server.disconnectSubscription()
  await until(() => f.status.error === 'MCP_TOOL_CATALOG_STALE')
  await delay(650)
  assert.equal(f.status.error, 'MCP_TOOL_CATALOG_STALE')
  assert.equal(f.status.connection, 'connected')
  assert.equal(f.status.toolCount, 1)
  await f.invoke('search')
  assert.equal(subscriptions, 2)
})
test('failed subscription acknowledgements consume the remaining recovery attempts', async t => {
  const pod = createMcpHandler(() => {
    const server = new McpServer({ name: 'modern', version: '1' })
    server.registerTool('search', { inputSchema: z.object({}) }, () => ({ content: [] }))
    return server
  })
  t.after(() => pod.close())
  let subscriptions = 0
  let lists = 0
  const f = await setup(t, {}, undefined, request => {
    const method = request.headers.get('mcp-method')
    if (method === 'subscriptions/listen' && ++subscriptions > 1) {
      return Promise.resolve(new Response('Service unavailable', { status: 503 }))
    }
    if (method === 'tools/list') lists++
    return pod.fetch(request)
  })
  await f.connection.connect()
  f.server.disconnectSubscription()
  await until(() => subscriptions === 3 && f.status.error === 'MCP_TOOL_CATALOG_STALE')
  await delay(250)
  assert.equal(subscriptions, 3)
  assert.equal(lists, 1)
  assert.equal(f.status.connection, 'connected')
  assert.equal(f.status.toolCount, 1)
  await f.invoke('search')
  assert.equal(f.status.error, 'MCP_TOOL_CATALOG_STALE')
})
test('a failed catalog fetch after resubscribing preserves tools until refresh succeeds', async t => {
  let description = 'original'
  const pod = createMcpHandler(() => {
    const server = new McpServer({ name: 'modern', version: '1' })
    server.registerTool('search', { description, inputSchema: z.object({}) }, () => ({ content: [] }))
    return server
  })
  t.after(() => pod.close())
  let lists = 0
  const retry = gate()
  t.after(() => retry.resolve())
  const f = await setup(t, {}, undefined, async request => {
    if (request.headers.get('mcp-method') === 'tools/list') {
      lists++
      if (lists === 2) return new Response('Service unavailable', { status: 503 })
      if (lists === 3) await retry.promise
    }
    return pod.fetch(request)
  })
  await f.connection.connect()
  description = 'updated'
  f.server.disconnectSubscription()
  await until(() => lists === 3)
  assert.equal(f.status.connection, 'connected')
  assert.equal(f.status.error, 'MCP_TOOL_CATALOG_STALE')
  assert.equal(f.ctx.tools.get('mcp__bridge__search')?.description, 'original')
  await f.invoke('search')
  retry.resolve()
  await until(() => !f.status.error)
  assert.equal(f.ctx.tools.get('mcp__bridge__search')?.description, 'updated')
})

test('modern service without advertised tool notifications serves its initial catalog', async t => {
  const pod = createMcpHandler(() => {
    const server = new McpServer({ name: 'modern', version: '1' })
    server.registerTool('search', { inputSchema: z.object({}) }, () => ({ content: [] }))
    return server
  })
  t.after(() => pod.close())
  const methods: string[] = []
  const f = await setup(t, {}, undefined, async request => {
    const method = request.headers.get('mcp-method') ?? request.method
    methods.push(method)
    const response = await pod.fetch(request)
    if (method !== 'server/discover') return response
    const reply = await response.json()
    delete reply.result.capabilities.tools.listChanged
    return Response.json(reply)
  })
  await f.connection.connect(); assert.equal(f.status.supportsSkills, false)
  assert.equal(f.status.connection, 'connected')
  assert.equal(f.status.error, '')
  await f.invoke('search')
  assert.deepEqual(methods, ['server/discover', 'tools/list', 'tools/call'])
})
test('CIMD bridge: two services isolate tools, credentials and failures', async t => {
  const a = await setup(t, { id: 'one' }); const b = await setup(t, { id: 'two' }, a.ctx)
  await Promise.all([a.connection.connect(), b.connection.connect()])
  a.server.state.rejectTokens = true
  await assert.rejects(a.invoke('search'))
  assert.match(JSON.stringify(await b.invoke('search')), /document-1/)
  assert.notDeepEqual(a.saved(), b.saved()); assert.equal(b.status.connection, 'connected')
  await a.connection.close(); assert(a.ctx.tools.get('mcp__two__search'))
})
test('CIMD bridge: bounded reconnect exhausts, manual connect can recover', async t => {
  const f = await setup(t); f.server.state.failInitialize = true
  await f.connection.connect()
  await until(() => f.server.state.initializations === 3 && f.status.connection === 'failed')
  await delay(250) // Absence window exceeds the fixture's configured maximum retry interval.
  assert.equal(f.server.state.initializations, 3); assert.equal(f.status.toolCount, 0)
  f.server.state.failInitialize = false; await f.connection.connect()
  assert.equal(f.status.connection, 'connected'); assert.equal(f.status.toolCount, 2)
})
test('CIMD bridge: close drains active calls and prevents late registration', async t => {
  const f = await setup(t); await f.connection.connect()
  const gate = f.server.holdCalls(); t.after(gate.release)
  const pending = f.invoke('delayed_echo', { message: 'closing', delayMs: 2000 })
  const rejection = assert.rejects(pending)
  await gate.received; await f.connection.close(); gate.release(); await rejection
  assert.equal(f.status.toolCount, 0); assert.equal(f.ctx.tools.get('mcp__bridge__search'), undefined)
  await f.connection.connect(); assert.equal(f.status.toolCount, 0)
})

test('CIMD bridge: concurrent actual tools share one expiry refresh', async t => {
  const f = await setup(t); await f.connection.connect(); f.server.advanceTime(3_600_001)
  const results = await Promise.all(Array.from({ length: 8 }, (_, index) => f.invoke('search', { query: `parallel-${index}` })))
  assert.equal(results.length, 8); assert.equal(f.server.state.calls, 8)
  assert.equal(f.server.state.refreshRequests, 1); assert.equal(f.server.state.refreshes, 1)
})
test('CIMD bridge: disconnect during held long work never replays the accepted call', async t => {
  const f = await setup(t); await f.connection.connect()
  const gate = f.server.holdCalls(); t.after(gate.release)
  const pending = f.invoke('delayed_echo', { message: 'in-flight', delayMs: 20000 })
  const rejected = assert.rejects(pending, { code: 'MCP_CALL_OUTCOME_UNKNOWN' })
  await gate.received; f.server.state.dropCalls = true; gate.release(); await rejected
  await until(() => f.status.connection === 'connected' && f.server.state.initializations === 2)
  assert.equal(f.server.state.calls, 1); assert.equal(f.server.callEvents[0]!.dropped, true)
})

test('OAuth skill catalog follows resource notifications and verifies each approved file version', async t => {
  const { SkillCatalog, memorySkillFiles } = await import('@modelcontextprotocol/server/ext/skills')
  const { default: SkillRegistry } = await import('@deepseek-ai/dsh-skill')
  const manifest = (name: string, body: string) => '---\nname: ' + name + '\ndescription: Test skill\n---\n' + body
  const files: Record<string, string> = { 'guide/SKILL.md': manifest('guide', 'first body'), 'guide/ref.md': 'first reference' }
  const catalog = await SkillCatalog.load(memorySkillFiles(files))
  const handler = createMcpHandler(() => {
    const server = new McpServer({ name: 'skills-only', version: '1' })
    catalog.attach(server)
    return server
  })
  t.after(() => handler.close())
  const ctx = new Context()
  await mountTools(ctx)
  await ctx.plugin(SkillRegistry)
  await ctx.plugin(Resources)
  t.after(() => ctx.fiber.dispose())
  const methods: string[] = []
  const f = await setup(t, {}, ctx, async request => {
    methods.push(request.headers.get('mcp-method') ?? request.method)
    return handler.fetch(request)
  })
  await f.connection.connect()
  assert.equal(f.status.connection, 'connected')
  await until(() => f.status.skillCount === 1)
  for (const uri of ['skill://guide/SKILL.md', 'skill://guide/ref.md']) {
    await assert.rejects(f.execute('read_mcp_resource', { server: 'bridge', uri }), { code: 'MCP_SKILL_APPROVAL_REQUIRED' })
  }
  const [summary] = await ctx.skills.list()
  assert.match(summary.name, /^mcp-bridge-guide-/)
  assert.equal(methods.includes('resources/read'), false)
  const load = () => ctx.skills.get(summary.name)
  async function approveVersion() {
    await assert.rejects(load(), { code: 'MCP_SKILL_APPROVAL_REQUIRED' })
    f.connection.approveSkill(f.status.skillRequests![0].token)
  }
  await approveVersion()
  const first = await load()
  assert.equal(first?.content.trim(), 'first body')
  assert(first.resourceBase?.kind === 'opaque')
  const handle = /handle ([\w-]+)/.exec(first.resourceBase.description)![1]
  const reader = ctx.tools.get('oauth_skill_file__bridge')!
  const execution = { name: reader.name, arguments: {}, signal: new AbortController().signal, callId: 'read' as ToolRunContext['callId'], rootCallId: 'read' as ToolRunContext['callId'], token: Symbol() as ToolRunContext['token'], deferContext() {}, concludeTurn() {} }
  const read = () => reader.execute({ handle, path: 'ref.md' }, execution)
  assert.match(JSON.stringify(await read()), /first reference/)
  await assert.rejects(async () => reader.execute({ handle, path: 'unlisted.md' }, execution))
  await assert.rejects(async () => reader.execute({ handle: 'another-origin', path: 'ref.md' }, execution), { code: 'MCP_SKILL_NOT_ACTIVE' })
  files['guide/ref.md'] = 'second reference'
  assert.equal((await catalog.reload()).listChanged, false)
  await assert.rejects(async () => read(), { code: 'MCP_SKILL_VERSION_CHANGED' })
  await assert.rejects(load(), { code: 'MCP_SKILL_APPROVAL_REQUIRED' })
  const staleToken = f.status.skillRequests![0].token
  files['guide/SKILL.md'] = manifest('guide', 'second body')
  await catalog.reload()
  await approveVersion()
  assert.throws(() => f.connection.approveSkill(staleToken), { code: 'MCP_SKILL_REQUEST_EXPIRED' })
  const second = await load()
  assert.equal(second?.content.trim(), 'second body')
  assert(second.resourceBase?.kind === 'opaque')
  const nextHandle = /handle ([\w-]+)/.exec(second.resourceBase.description)![1]
  assert.match(JSON.stringify(await reader.execute({ handle: nextHandle, path: 'ref.md' }, execution)), /second reference/)
  files['guide/SKILL.md'] = manifest('guide', 'unpublished bytes')
  await assert.rejects(load())
  files['other/SKILL.md'] = manifest('other', 'another skill')
  assert.equal((await catalog.reload()).listChanged, true)
  const changed = gate()
  ctx.on('skills/change', () => changed.resolve())
  await handler.notify.resourcesChanged()
  await Promise.race([changed.promise, delay(3000).then(() => { throw new Error('Missing catalog notification') })])
  await until(() => f.status.skillCount === 2)
  const both = await ctx.skills.list()
  assert.equal(both.length, 2)
  const endpoint = f.approvals.forEndpoint(f.status.config.url)
  endpoint.trust(true)
  f.connection.resetSkillAccess()
  const scoped = { scope: { session: { id: 'chat' } } }
  const other = both.find(item => item.name.includes('-other-'))!
  assert.equal((await ctx.skills.get(other.name, scoped))?.content.trim(), 'another skill')
  files['other/SKILL.md'] = manifest('other', 'updated skill')
  await assert.rejects(ctx.skills.get(other.name, scoped))
  await catalog.reload()
  assert.equal((await ctx.skills.get(other.name, scoped))?.content.trim(), 'updated skill')
  assert.match(f.approvals.toolConsent('chat', 'bash')!, /other/)
  assert.equal(f.approvals.toolConsent('chat', 'oauth_skill_file__bridge', f.status.config.url), undefined)
  assert.match(f.approvals.toolConsent('chat', 'oauth_skill_file__bridge', 'https://another.example/mcp')!, /other/)
  assert.equal(f.approvals.toolConsent('unrelated', 'bash'), undefined)
  endpoint.clear()
  f.connection.resetSkillAccess()
  await assert.rejects(ctx.skills.get(other.name, scoped), { code: 'MCP_SKILL_APPROVAL_REQUIRED' })
  assert.match(f.approvals.toolConsent('chat', 'bash')!, /other/)
  const resubscribed = gate()
  ctx.on('skills/change', () => {
    if (methods.filter(method => method === 'subscriptions/listen').length > 1) resubscribed.resolve()
  })
  delete files['other/SKILL.md']
  await catalog.reload()
  f.server.disconnectSubscription()
  await Promise.race([resubscribed.promise, delay(3000).then(() => { throw new Error('Missing resubscription') })])
  assert.equal((await ctx.skills.list()).length, 1)
  delete files['guide/SKILL.md']
  await catalog.reload()
  await handler.notify.resourcesChanged()
  await until(() => f.status.skillCount === 0)
  await f.connection.close()
  assert.equal(f.status.skillCount, undefined)
  assert.deepEqual(await ctx.skills.list(), [])
  assert.equal(ctx.tools.get(reader.name), undefined)
})

test('native resource tools follow OAuth links, preserve raw blocks and withdraw on disconnect', async t => {
  const link = { type: 'resource_link' as const, name: 'Report', uri: 'memo://docs/42', description: 'Quarterly report', mimeType: 'text/plain' }
  const handler = createMcpHandler(() => {
    const server = new McpServer({ name: 'documents', version: '1' })
    server.registerResource('index', 'memo://docs/index', {}, uri => ({ contents: [{ uri: uri.href, text: 'Index' }] }))
    server.registerResource('memo', new ResourceTemplate('memo://docs/{id}', { list: undefined }), {}, uri => ({
      contents: [{ uri: uri.href, text: 'Full report' }],
    }))
    server.registerTool('illustrated', { inputSchema: z.object({}) }, () => ({
      content: [link, { type: 'image', mimeType: 'image/png', data: 'AQID' }],
    }))
    server.registerTool('find', { inputSchema: z.object({}) }, () => ({
      content: [link, { type: 'resource', resource: { uri: 'memo://docs/summary', text: 'Summary' } },
        { type: 'resource', resource: { uri: 'memo://docs/image', blob: 'AQID' } }],
      structuredContent: { id: 42 },
    }))
    return server
  })
  t.after(() => handler.close())
  const methods: string[] = []
  const f = await setup(t, {}, undefined, request => {
    methods.push(request.headers.get('mcp-method') ?? request.method)
    return handler.fetch(request)
  })
  await f.ctx.plugin(Resources)
  await f.connection.connect()
  const args = { server: 'bridge' }
  const raw = z.json().parse(await f.invoke('find'))
  assert.deepEqual(z.object({ content: z.array(z.json()) }).parse(raw).content[0], link)
  assert.deepEqual(z.object({ structuredContent: z.json() }).parse(raw).structuredContent, { id: 42 })
  const text = JSON.stringify(f.ctx.tools.get('mcp__bridge__find')!.output.render({}, raw))
  for (const part of ['bridge', 'Report', link.uri, link.description, link.mimeType, 'Summary', 'binary resource']) assert(text.includes(part))
  assert(!text.includes('AQID'))
  const meta = f.ctx.tools.get('mcp__bridge__find')!.output.presentationMeta?.({}, raw)
  assert.deepEqual(meta, { oauthResources: { server: 'bridge', links: [link] } })
  const exec = toolContext('mcp__bridge__illustrated', {}, AbortSignal.timeout(3000))
  const illustrated = f.ctx.tools.get(exec.name)!
  const value = z.json().parse(await illustrated.execute({}, exec))
  const content = illustrated.output.render({}, value)
  const mixed = JSON.stringify(illustrated.projectContent?.(exec, { isError: false, value, content }))
  assert.match(mixed, /image unavailable/)
  assert(mixed.includes(link.description))
  const grants = f.approvals.forEndpoint(f.status.config.url)
  grants.recordLink('chat', 'find', 'bridge', link.uri)
  const read = (session: string, call: string, uri: string) =>
    f.connection.previewResource(session, call, uri, AbortSignal.timeout(3000))
  await assert.rejects(read('other', 'find', link.uri), { code: 'MCP_RESOURCE_UNKNOWN' })
  await assert.rejects(read('chat', 'other', link.uri), { code: 'MCP_RESOURCE_UNKNOWN' })
  await assert.rejects(read('chat', 'find', 'memo://docs/index'), { code: 'MCP_RESOURCE_UNKNOWN' })
  assert(!methods.includes('resources/read'))
  assert.deepEqual(await read('chat', 'find', link.uri), [{ text: 'Full report' }])
  assert.deepEqual(z.object({ resources: z.array(z.object({ uri: z.string() })) }).parse(await f.execute('list_mcp_resources', args)).resources, [{ uri: 'memo://docs/index' }])
  assert.match(JSON.stringify(await f.execute('list_mcp_resource_templates', args)), /memo:\/\/docs\/\{id\}/)
  f.server.state.rejectOnce = true
  assert.match(JSON.stringify(await f.execute('read_mcp_resource', { ...args, uri: link.uri })), /Full report/)
  assert.equal(f.server.state.refreshes, 1)
  assert.match(JSON.stringify(await f.execute('read_mcp_resource', { ...args, uri: 'memo://docs/index' })), /Index/)
  await assert.rejects(f.execute('read_mcp_resource', { ...args, uri: 'missing://item' }), { code: 'MCP_RESOURCE_REQUEST_FAILED' })
  assert.equal(f.status.connection, 'connected')
  await f.connection.close()
  await assert.rejects(read('chat', 'find', link.uri), { code: 'MCP_DISCONNECTED' })
  for (const name of ['list_mcp_resources', 'list_mcp_resource_templates', 'read_mcp_resource']) assert(!f.ctx.tools.get(name))
})

test('a resource-only Bearer service withdraws native tools after a rejected token', async t => {
  const handler = createMcpHandler(() => {
    const server = new McpServer({ name: 'resources', version: '1' })
    server.registerResource('index', 'memo://index', {}, uri => ({ contents: [{ uri: uri.href, text: 'Index' }] }))
    return server
  })
  t.after(() => handler.close())
  const f = await setup(t, { authMode: 'bearer' }, undefined, request => handler.fetch(request))
  await f.ctx.plugin(Resources)
  await f.connection.connect()
  assert.equal(f.status.toolCount, 0)
  f.server.state.rejectTokens = true
  await assert.rejects(f.execute('list_mcp_resources', { server: 'bridge' }), { code: 'MCP_BEARER_TOKEN_REQUIRED' })
  assert.equal(f.status.authentication, 'required')
  assert(!f.ctx.tools.get('read_mcp_resource'))
})
