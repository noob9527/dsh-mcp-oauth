/** Host cleanup and identity isolation through the published Remote API. */
import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { Context } from '@deepseek-ai/cordis'
import Registry from '@deepseek-ai/dsh-typert-registry'
import Gateway from '@deepseek-ai/dsh-api-gateway'
import RemoteAccess from '@deepseek-ai/dsh-api-remote-access'
import { Peer } from '@deepseek-ai/dsh-client-connection'
import Credentials from '@deepseek-ai/dsh-credentials-local'
import Authorization from '@deepseek-ai/dsh-authorization'
import Tools from '@deepseek-ai/dsh-tools'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import { z } from 'zod'
import { withCallbackListener } from '../src/index.ts'
import { serverSchema, statusSchema } from '../src/config.ts'
import { Provider, binding } from '../src/provider.ts'
import { reserveCallback } from './callback-reservation.ts'
import { fixture, approve } from './fixture.ts'
import { authorizationResponse } from './manual-consent.ts'
import { metadataHost } from './cimd-document.ts'

async function host(t: TestContext, manual = false) {
  const callback = await reserveCallback(t)
  const redirectUrl = manual ? 'https://callback.example.com/oauth/response' : callback.url
  const metadata = await metadataHost(redirectUrl); t.after(() => metadata.close())
  const server = await fixture({ cimd: metadata }); t.after(() => server.close())
  const dir = await mkdtemp(join(tmpdir(), 'mcp-lifecycle-')); const ctx = new Context()
  t.after(async () => { await ctx.fiber.dispose(); await rm(dir, { recursive: true, force: true }) })
  const credentials = join(dir, 'credentials.yaml')
  ctx.provide('profileContext', { name: 'test', dir, patchPath: join(dir, 'cordis.patch.yml'), installAnchor: dir, cwd: dir, home: dir, startedBundles: [], overlays: [], telemetryDisabledEnv: undefined })
  await ctx.plugin(Registry); await ctx.plugin(RemoteAccess); await ctx.plugin(Gateway)
  await ctx.plugin(Credentials, { path: credentials, watch: false }); await ctx.plugin(Authorization)
  await ctx.plugin(SystemPrompt); await ctx.plugin(Tools)
  const plugin = withCallbackListener(manual ? async () => { throw new Error('Unexpected manual listener') } : callback.receive); const fiber = ctx.plugin(plugin); await fiber
  const peer = new Peer(ctx, { principal: { kind: 'owner' } })
  const call = (method: string, args: Record<string, unknown> = {}) => ctx.typertGateway.invoke({ peer, namespace: 'mcpOAuth', method, args })
  const row = async () => z.array(statusSchema).parse(await call('list'))[0]!
  const until = async (predicate: (value: Awaited<ReturnType<typeof row>>) => boolean) => {
    const deadline = Date.now() + 5000
    for (;;) { const value = await row(); if (predicate(value)) return value; if (Date.now() > deadline) throw new Error('Host state did not settle'); await delay(10) }
  }
  const config = serverSchema.parse({ id: 'test', label: 'Test', url: server.origin + '/mcp', mode: 'cimd', metadataUrl: metadata.url, redirectUrl, callbackMode: manual ? 'manual' : 'local' })
  await call('save', { config })
  const login = async () => { await call('act', { id: 'test', action: 'login' }); const pending = await until(value => !!value.authorizationUrl); await approve(pending.authorizationUrl); await until(value => value.connection === 'connected') }
  return { ctx, server, callback, metadata, dir, credentials, config, call, row, until, login, fiber, plugin }
}
for (const action of ['clear', 'disable', 'unload'] as const) test(`CIMD Host: ${action} during login closes callback and cannot restore grant`, async t => {
  const f = await host(t)
  await f.call('act', { id: 'test', action: 'login' }); const waiting = await f.until(row => !!row.authorizationUrl)
  assert(waiting.authorizationUrl)
  if (action === 'unload') await f.fiber.dispose()
  else if (action === 'disable') await f.call('save', { config: { ...f.config, enabled: false } })
  else await f.call('act', { id: 'test', action: 'clear' })
  assert.equal(f.callback.server.listening, false); assert.equal(f.ctx.tools.get('mcp__test__search'), undefined)
  await assert.rejects(approve(waiting.authorizationUrl))
  assert.equal(f.server.state.tokenExchanges, 0)
  if (action !== 'unload') { const row = await f.row(); assert.equal(row.authentication, 'required'); assert.equal(row.authorizationUrl, '') }
})
for (const action of ['clear', 'disable', 'unload'] as const) test(`CIMD Host: ${action} during refresh prevents late credential write`, async t => {
  const f = await host(t); await f.login()
  f.server.advanceTime(3_600_001)
  // Reconnect forces token evaluation even with no model request.
  await f.call('save', { config: { ...f.config, enabled: false } })
  const before = await readFile(f.credentials, 'utf8')
  const gate = f.server.holdRefresh(); t.after(gate.release)
  // Shorten the next provider's known expiry by configuring early refresh.
  f.server.state.tokenSeconds = 1
  // The saved client clock has not advanced, so invalidate the access token at the server;
  // initialize receives 401 and initiates refresh.
  await f.call('save', { config: f.config })
  await gate.received
  if (action === 'unload') await f.fiber.dispose()
  else if (action === 'disable') await f.call('save', { config: { ...f.config, enabled: false } })
  else await f.call('act', { id: 'test', action: 'clear' })
  gate.release()
  assert.equal(f.ctx.tools.get('mcp__test__search'), undefined)
  const after = await readFile(f.credentials, 'utf8')
  if (action === 'clear') assert(!after.includes('access_token'))
  else assert.equal(after, before)
  if (action !== 'unload') assert.equal((await f.row()).toolCount, 0)
})
test('CIMD Host: disable retains grant, enable restores tools, delete removes authorization', async t => {
  const f = await host(t); await f.login()
  const before = await readFile(f.credentials, 'utf8')
  await f.call('save', { config: { ...f.config, enabled: false } })
  assert.equal((await f.row()).connection, 'disabled'); assert.equal(f.ctx.tools.get('mcp__test__search'), undefined)
  assert.equal(await readFile(f.credentials, 'utf8'), before)
  assert.equal((await f.row()).authentication, 'authorized')
  await f.call('save', { config: f.config }); await f.until(row => row.connection === 'connected')
  assert.equal(f.server.state.authorizations, 1)
  await f.call('act', { id: 'test', action: 'remove' })
  assert.deepEqual(await f.call('list'), []); assert.equal(f.ctx.authorization.list().length, 0)
  assert(!((await readFile(f.credentials, 'utf8')).includes('access_token')))
})
test('rejected authorization stays sign-in required through disable, restart and enable', async t => {
  const f = await host(t, true)
  const signIn = async () => {
    await f.call('act', { id: 'test', action: 'login' })
    const { authorizationUrl } = await f.until(row => !!row.authorizationUrl)
    await f.call('submitResponse', { id: 'test', response: await authorizationResponse(authorizationUrl) })
    await f.until(row => row.connection === 'connected')
  }
  await signIn()
  f.server.state.rejectTokens = true
  await f.call('act', { id: 'test', action: 'reconnect' })
  await f.until(row => row.error === 'OAUTH_LOGIN_REQUIRED' && row.authentication === 'required')
  await f.call('save', { config: { ...f.config, enabled: false } })
  assert.equal((await f.row()).authentication, 'required')
  await f.fiber.dispose(); await f.ctx.plugin(f.plugin)
  assert.equal((await f.row()).connection, 'disabled')
  assert.equal((await f.row()).authentication, 'required')
  await f.call('save', { config: f.config })
  assert.equal((await f.row()).authentication, 'required')
  assert.equal(f.server.state.authorizations, 1)
  f.server.state.rejectTokens = false
  await signIn()
  await f.call('save', { config: { ...f.config, enabled: false } })
  assert.equal((await f.row()).authentication, 'authorized')
})
test('CIMD Host: changing metadata identity does not reuse previous authorization', async t => {
  const f = await host(t); await f.login()
  await f.call('save', { config: { ...f.config, metadataUrl: 'https://other.example.com/client.json' } })
  assert.equal((await f.row()).authentication, 'required'); assert.equal((await f.row()).toolCount, 0)
  assert.equal(f.ctx.tools.get('mcp__test__search'), undefined)
})
for (const change of [ { url: 'https://other.example.com/mcp' }, { metadataUrl: 'https://other.example.com/client.json' }, { redirectUrl: 'http://127.0.0.1:6275/oauth/callback' }, { scope: 'different' }, { mode: 'preregistered' as const, clientId: 'other' } ]) test(`grant identity excludes changed ${Object.keys(change).join('/')}`, async () => {
  const config = serverSchema.parse({ id: 'test', label: 'Test', url: 'https://mcp.example.com/mcp', mode: 'cimd', metadataUrl: 'https://client.example.com/client.json' })
  const provider = new Provider({ ...config, ...change }, { read: async () => ({ version: 1, binding: binding(config), tokens: { access_token: 'fixture-token', token_type: 'Bearer' } }), write: async () => {} })
  await provider.load(); assert.equal(provider.authorized, false); await provider.stop()
})
test('CIMD explicit unsupported discovery does not register or open a browser', async t => {
  const callback = await reserveCallback(t); const server = await fixture(); t.after(() => server.close()); server.state.cimdSupported = false
  const config = serverSchema.parse({ id: 'test', label: 'Test', url: server.origin + '/mcp', mode: 'cimd', metadataUrl: 'https://client.example.com/client.json', redirectUrl: callback.url })
  const provider = new Provider(config, { read: async () => undefined, write: async () => {} }, callback.receive); t.after(() => provider.stop())
  await assert.rejects(provider.login(new AbortController().signal, () => assert.fail('Must not open browser')), { code: 'OAUTH_CIMD_UNSUPPORTED' })
  assert.equal(server.state.registrations, 0); assert.equal(callback.server.listening, false)
})
test('CIMD authorization timeout closes its callback listener', async t => {
  const callback = await reserveCallback(t); const server = await fixture(); t.after(() => server.close())
  const config = serverSchema.parse({ id: 'timeout', label: 'Timeout', url: server.origin + '/mcp', redirectUrl: callback.url, authTimeoutMs: 100 })
  const provider = new Provider(config, { read: async () => undefined, write: async () => {} }, callback.receive); t.after(() => provider.stop())
  await assert.rejects(provider.login(new AbortController().signal, () => {}))
  assert.equal(callback.server.listening, false); assert.equal(provider.authorized, false)
})

for (const action of ['clear', 'disable', 'unload', 'cancel'] as const) test(`manual Host: ${action} rejects late response without writing credentials`, async t => {
  const f = await host(t, true)
  await f.call('act', { id: 'test', action: 'login' })
  const waiting = await f.until(row => !!row.authorizationUrl)
  const response = await authorizationResponse(waiting.authorizationUrl)
  if (action === 'unload') await f.fiber.dispose()
  else if (action === 'disable') await f.call('save', { config: { ...f.config, enabled: false } })
  else await f.call('act', { id: 'test', action })
  await assert.rejects(f.call('submitResponse', { id: 'test', response }))
  assert.equal(f.server.state.tokenExchanges, 0)
})

test('manual Host response is owner-only, consumed once, and absent from state, config, grant and logs', async t => {
  const logs: unknown[][] = []
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) t.mock.method(console, method, (...args: unknown[]) => logs.push(args))
  const f = await host(t, true)
  await f.call('act', { id: 'test', action: 'login' })
  const waiting = await f.until(row => !!row.authorizationUrl)
  const response = await authorizationResponse(waiting.authorizationUrl)
  const code = new URL(response).searchParams.get('code')!
  const guest = new Peer(f.ctx, { principal: { kind: 'oauth-test-guest' } })
  await assert.rejects(f.ctx.typertGateway.invoke({ peer: guest, namespace: 'mcpOAuth', method: 'submitResponse', args: { id: 'test', response } }))
  assert.equal(f.server.state.tokenExchanges, 0)
  await assert.rejects(f.call('submitResponse', { id: 'test', response: response.replace('state=', 'invalid=') }), error => !String(error).includes(code))
  assert.equal(await f.call('submitResponse', { id: 'test', response }), null)
  await assert.rejects(f.call('submitResponse', { id: 'test', response }))
  await f.until(row => row.connection === 'connected')
  for (const text of [JSON.stringify(await f.call('list')), await readFile(join(f.dir, 'mcp-oauth', 'servers.json'), 'utf8'), await readFile(f.credentials, 'utf8'), JSON.stringify(logs)]) {
    assert(!text.includes(code)); assert(!text.includes(response))
  }
  assert.equal(f.server.state.tokenExchanges, 1)
  assert(f.ctx.tools.get('mcp__test__search'))
  assert.equal(f.ctx.tools.get('submitResponse'), undefined)
})

test('service order survives reconnect, edit, clear and host restart', async t => {
  const f = await host(t)
  await f.login()
  await f.call('save', { config: { ...f.config, id: 'another', enabled: false } })
  const ids = async () => z.array(statusSchema).parse(await f.call('list')).map(row => row.config.id)
  const expected = ['test', 'another']
  await f.call('act', { id: 'test', action: 'reconnect' })
  assert.deepEqual(await ids(), expected)
  await f.until(row => row.connection === 'connected')
  await f.call('save', { config: { ...f.config, label: 'Renamed' } })
  await f.call('act', { id: 'test', action: 'clear' })
  assert.deepEqual(await ids(), expected)
  await f.fiber.dispose()
  await f.ctx.plugin(f.plugin)
  assert.deepEqual(await ids(), expected)
  await f.call('act', { id: 'test', action: 'remove' })
  assert.deepEqual(await ids(), ['another'])
  await f.call('save', { config: f.config })
  assert.deepEqual(await ids(), ['another', 'test'])
})

test('an endpoint-bound Bearer token connects without OAuth and can be replaced after rejection', async t => {
  const f = await host(t)
  const config = { ...f.config, authMode: 'bearer' }
  const bearerToken = f.server.issueBearerToken()
  await assert.rejects(f.call('save', { config }))
  await f.call('save', { config, bearerToken })
  await f.until(row => row.connection === 'connected')
  assert(f.ctx.tools.get('mcp__test__search'))
  assert.equal(f.ctx.authorization.list().length, 0)
  await assert.rejects(f.call('act', { id: config.id, action: 'login' }))
  const target = { id: config.id, url: config.url }
  assert.equal(await f.call('readBearerToken', target), bearerToken)
  await assert.rejects(f.call('readBearerToken', { ...target, url: config.url + '/other' }))
  assert(!JSON.stringify(await f.call('list')).includes(bearerToken))
  assert(!(await readFile(join(f.dir, 'mcp-oauth', 'servers.json'), 'utf8')).includes(bearerToken))
  await assert.rejects(f.call('save', { config: { ...config, url: config.url + '/other' } }))
  await f.fiber.dispose()
  await f.ctx.plugin(f.plugin)
  await f.until(row => row.connection === 'connected')
  await f.call('save', { config, bearerToken: 'wrong-token' })
  assert.equal((await f.until(row => row.authentication === 'required')).error, 'MCP_BEARER_TOKEN_REQUIRED')
  await f.call('save', { config, bearerToken })
  await f.until(row => row.connection === 'connected')
  assert.equal(f.server.state.authorizations, 0)
  assert.equal(f.server.state.tokenExchanges, 0)
  assert.equal(f.server.state.refreshRequests, 0)
  await f.call('save', { config: f.config })
  assert.equal(await f.call('readBearerToken', target), '')
  await f.login()
  assert.equal(await f.call('readBearerToken', target), '')
  await f.call('act', { id: config.id, action: 'clear' })
  assert.equal((await f.row()).authentication, 'required')
})
