/** Profile-local service configuration and authorization ownership. */
import { mkdir, readFile, rename, writeFile, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { Context } from '@deepseek-ai/cordis'
import { TypertRemoteService, principalOf, Remote } from '@deepseek-ai/dsh-typert-protocol'
import { credentialKey } from '@deepseek-ai/dsh-credentials'
import type {} from '@deepseek-ai/dsh-authorization'
import type {} from '@deepseek-ai/dsh-app-boot'
import type {} from '@deepseek-ai/dsh-typert-registry'
import type {} from '@deepseek-ai/dsh-tools'
import { z } from 'zod'
import { bearerTokenSchema, serverSchema, type ServerConfig, type ServerStatus, type Action } from './config.ts'
import { Provider } from './provider.ts'
import { SkillApprovals } from './skill-approvals.ts'
import { Connection } from './connection.ts'
import { OAuthMcpError } from './errors.ts'
import { remoteInfo } from './remote.ts'
import { listenCallback } from './callback.ts'

declare module '@deepseek-ai/cordis' { interface Context { mcpOAuth: McpOAuth } }
type Entry = { provider: Provider; connection: Connection; status: ServerStatus; disposeFlow?: () => void; attempt?: AbortController; login?: Promise<void> }
const settings = z.object({ additionalExecutionTools: z.array(z.string().min(1)).default([]) })
export const name = 'mcp-oauth'
export const inject = ['tools', 'authorization', 'credentials', 'profileContext', 'typert']
export class McpOAuth extends TypertRemoteService {
  private entries = new Map<string, Entry>()
  private tail = Promise.resolve()
  private closed = false
  private profile = ''
  private configFile = ''
  private approvals!: SkillApprovals
  private readonly createConnection: (provider: Provider, status: ServerStatus) => Connection
  constructor(ctx: Context, private readonly receiveCallback: typeof listenCallback = listenCallback, private readonly additionalExecutionTools: readonly string[] = []) {
    super(ctx, 'mcpOAuth')
    // Connections register providers on the plugin's context across remote invocations.
    this.createConnection = (provider, status) => new Connection(ctx, provider, status, this.approvals.forEndpoint(provider.config.url))
  }
  async start(): Promise<void> {
    this.profile = await realpath(this.ctx.profileContext.dir)
    const dir = join(this.profile, 'mcp-oauth')
    await mkdir(dir, { recursive: true, mode: 0o700 })
    this.approvals = new SkillApprovals(join(dir, 'skill-approvals.sqlite'), this.additionalExecutionTools)
    this.ctx.on('tools/pre-execute', async (exec, next) => {
      const decision = await next()
      if (!exec.agent) return decision
      const prefix = 'oauth_skill_file__'
      const readerUrl = exec.name.startsWith(prefix) ? this.entries.get(exec.name.slice(prefix.length))?.status.config.url : undefined
      return this.approvals.toolDecision(exec.agent.session.id, exec.name, decision, readerUrl)
    })
    this.configFile = join(dir, 'servers.json')
    let values: ServerConfig[] = []
    try { values = z.array(serverSchema).parse(JSON.parse(await readFile(this.configFile, 'utf8'))) }
    catch (error) { if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw new OAuthMcpError('OAUTH_CONFIG_UNREADABLE') }
    if (new Set(values.map(value => value.id)).size !== values.length) throw new OAuthMcpError('OAUTH_DUPLICATE_SERVER')
    for (const config of values) await this.mount(config)
  }
  private key(id: string) { return credentialKey('mcp-oauth', 'grant-' + createHash('sha256').update(JSON.stringify([this.profile, id])).digest('hex')) }
  private owner(): void {
    if (this.closed) throw new OAuthMcpError('OAUTH_STOPPED')
    if (!this.ctx.invocation || principalOf(this.ctx.invocation) !== undefined) throw new OAuthMcpError('OAUTH_OWNER_REQUIRED')
  }
  @Remote
  list(): ServerStatus[] { this.owner(); return [...this.entries.values()].map(entry => ({ ...structuredClone(entry.status), approvedSkills: this.approvals.forEndpoint(entry.status.config.url).entries(), serviceSkillApproval: this.approvals.forEndpoint(entry.status.config.url).trusted() })) }
  /** Read the manually supplied credential when the owner opens the service editor. */
  @Remote
  readBearerToken(id: string, url: string): string {
    const entry = this.ownerEntry(id, url)
    return entry.status.config.authMode === 'bearer' ? entry.provider.tokens()?.access_token ?? '' : ''
  }
  private serialize(run: () => Promise<void>): Promise<void> {
    const task = this.tail.then(run)
    this.tail = task.catch(() => {})
    return task
  }
  @Remote
  async save(input: ServerConfig, secret?: string, bearerToken?: string): Promise<null> {
    this.owner()
    const config = serverSchema.parse(input)
    await this.serialize(async () => {
      const previous = this.entries.get(config.id)
      const sameBearer = previous?.status.config.authMode === 'bearer' && previous.status.config.url === config.url
      if (config.authMode === 'bearer') {
        if (secret !== undefined || (bearerToken === undefined ? !sameBearer : !bearerTokenSchema.safeParse(bearerToken).success))
          throw new OAuthMcpError('MCP_BEARER_TOKEN_REQUIRED')
      } else if (bearerToken !== undefined) throw new OAuthMcpError('MCP_UNEXPECTED_BEARER_TOKEN')
      if (previous) await this.closeEntry(previous)
      const key = this.key(config.id)
      let restoreCredential: (() => Promise<unknown>) | undefined
      try {
        const prior = await this.ctx.credentials.readRecord(key)
        restoreCredential = () => prior ? this.ctx.credentials.modifyRecord(key, async () => prior) : this.ctx.credentials.deleteRecord(key)
        if (previous?.status.config.authMode === 'bearer' && config.authMode === 'oauth') await this.ctx.credentials.deleteRecord(key)
        await this.mount(config, secret, bearerToken, false)
        await this.persist()
      } catch {
        const mounted = this.entries.get(config.id)
        if (mounted && mounted !== previous) await this.closeEntry(mounted)
        if (restoreCredential) await restoreCredential()
        if (previous) await this.mount(previous.status.config)
        else this.entries.delete(config.id)
        throw new OAuthMcpError('OAUTH_CONFIG_WRITE_FAILED')
      }
      const entry = this.entries.get(config.id)!
      if (config.enabled && entry.provider.authorized && !entry.status.error) void entry.connection.connect()
    })
    return null
  }
  @Remote
  async act(id: string, action: Action): Promise<null> {
    this.owner()
    await this.serialize(async () => {
      const entry = this.entries.get(id)
      if (!entry) throw new OAuthMcpError('OAUTH_SERVER_NOT_FOUND')
      if (action === 'cancel') { entry.attempt?.abort(); return }
      if (action === 'login') {
        if (entry.status.config.authMode === 'bearer') throw new OAuthMcpError('MCP_BEARER_TOKEN_REQUIRED')
        if (entry.login) throw new OAuthMcpError('OAUTH_BUSY')
        if (!entry.status.config.enabled) throw new OAuthMcpError('OAUTH_DISABLED')
        await entry.connection.close()
        entry.connection = this.createConnection(entry.provider, entry.status)
        const controller = new AbortController(); entry.attempt = controller
        entry.status.authentication = 'authorizing'; entry.status.error = ''
        entry.login = this.ctx.authorization.begin({ key: this.key(id), signal: controller.signal, interaction: {
          notify: notice => { entry.status.authorizationUrl = notice.url ?? '' },
          prompt: async () => { throw new OAuthMcpError('OAUTH_INTERACTION_UNSUPPORTED') },
        } }).then(async outcome => {
          if (outcome.status === 'authorized' && !controller.signal.aborted) {
            entry.status.authentication = 'authorized'; await entry.connection.connect()
          }
        }).catch(error => {
          entry.status.error = controller.signal.aborted ? 'OAUTH_CANCELLED' : error instanceof OAuthMcpError ? error.code : 'OAUTH_FAILED'
        }).finally(() => {
          entry.status.authorizationUrl = ''; entry.attempt = undefined; entry.login = undefined
          if (entry.status.authentication === 'authorizing') entry.status.authentication = entry.provider.authorized ? 'authorized' : 'required'
        })
        return
      }
      const config = entry.status.config
      if (action === 'clear' || action === 'remove') { this.approvals.forEndpoint(config.url).clear(); this.resetEndpoint(config.url) }
      await this.closeEntry(entry)
      if (action === 'clear' || action === 'remove') await this.ctx.credentials.deleteRecord(this.key(id))
      if (action !== 'remove') await this.mount(config)
      if (action === 'remove') {
        try { await this.persist(id); this.entries.delete(id) }
        catch { await this.mount(config); throw new OAuthMcpError('OAUTH_CONFIG_WRITE_FAILED') }
      }
    })
    return null
  }
  /** Accept a sensitive response only for the owner's currently pending manual login. */
  @Remote
  async submitResponse(id: string, response: string): Promise<null> {
    this.owner()
    await this.serialize(async () => {
      const entry = this.entries.get(id)
      if (!entry || !entry.status.config.enabled || entry.status.authentication !== 'authorizing' || !entry.status.authorizationUrl) throw new OAuthMcpError('OAUTH_RESPONSE_INACTIVE')
      entry.provider.submitResponse(response)
    })
    return null
  }
  @Remote
  async setServiceSkillApproval(id: string, url: string, enabled: boolean): Promise<null> {
    this.owner()
    await this.serialize(async () => {
      if (this.entries.get(id)?.status.config.url !== url) throw new OAuthMcpError('OAUTH_SERVER_NOT_FOUND')
      this.approvals.forEndpoint(url).trust(enabled)
      this.resetEndpoint(url)
    })
    return null
  }
  private resetEndpoint(url: string): void {
    for (const entry of this.entries.values()) if (entry.status.config.url === url) entry.connection.resetSkillAccess()
  }
  private ownerEntry(id: string, url: string) {
    this.owner()
    const entry = this.entries.get(id)
    if (!entry || entry.status.config.url !== url) throw new OAuthMcpError('OAUTH_SERVER_NOT_FOUND')
    return entry
  }
  @Remote
  async approveVersion(id: string, url: string, uri: string, version: string): Promise<null> {
    await this.ownerEntry(id,url).connection.approveVersion(uri, version)
    return null
  }
  @Remote
  previewResource(id: string, session: string, callId: string, uri: string) {
    this.owner()
    const entry = this.entries.get(id)
    if (!entry) throw new OAuthMcpError('OAUTH_SERVER_NOT_FOUND')
    return entry.connection.previewResource(session, callId, uri, this.ctx.invocation!.signal)
  }
  @Remote
  skillCatalog(id: string, url: string) { return this.ownerEntry(id, url).connection.skillCatalog() }
  @Remote
  reviewSkill(id: string, url: string, uri: string, version: string, resource?: string) {
    return this.ownerEntry(id, url).connection.reviewSkill(uri, version, resource)
  }
  @Remote
  revokeSkill(id: string, url: string, uri: string, version: string): null {
    this.ownerEntry(id, url)
    const store = this.approvals.forEndpoint(url)
    if (store.get(uri) !== version) throw new OAuthMcpError('MCP_SKILL_VERSION_CHANGED')
    store.delete(uri)
    for (const entry of this.entries.values()) if (entry.status.config.url === url) entry.connection.revokeSkill(uri)
    return null
  }
  @Remote
  approveSkill(id: string, token: string): null {
    this.owner()
    const entry = this.entries.get(id)
    if (!entry) throw new OAuthMcpError('OAUTH_SERVER_NOT_FOUND')
    entry.connection.approveSkill(token)
    return null
  }
  private async mount(config: ServerConfig, secret?: string, bearerToken?: string, connect = true): Promise<void> {
    if (this.closed) throw new OAuthMcpError('OAUTH_STOPPED')
    const key = this.key(config.id)
    const provider = new Provider(config, {
      read: async () => { const record = await this.ctx.credentials.readRecord(key); return record?.kind === 'grant' ? record.payload : undefined },
      write: async payload => { await this.ctx.credentials.modifyRecord(key, async () => ({ kind: 'grant', payload })) },
    }, this.receiveCallback)
    let failure = ''
    try { await provider.load() }
    catch { failure = 'OAUTH_INVALID_GRANT_RECORD' }
    if (bearerToken !== undefined) { await provider.setBearerToken(bearerToken); failure = '' }
    if (secret !== undefined) await provider.setSecret(secret)
    const status: ServerStatus = { config, authentication: provider.authorized ? 'authorized' : 'required', connection: config.enabled ? 'disconnected' : 'disabled', toolCount: 0, error: failure, authorizationUrl: '' }
    const disposeFlow = config.authMode === 'bearer' ? undefined : this.ctx.authorization.registerFlow({ key, label: config.label, methods: [{ id: 'oauth', label: 'OAuth' }],
      run: async session => provider.login(session.signal, url => session.notify({ message: 'Open the authorization page.', url })),
    })
    const connection = this.createConnection(provider, status)
    this.entries.set(config.id, { provider, connection, status, disposeFlow })
    if (connect && config.enabled && provider.authorized && !failure) void connection.connect()
  }
  private async closeEntry(entry: Entry): Promise<void> {
    entry.attempt?.abort(); entry.disposeFlow?.()
    const closing = entry.connection.close()
    await entry.provider.stop(); await entry.login; await closing
  }
  private async persist(removedId?: string): Promise<void> {
    await mkdir(join(this.profile, 'mcp-oauth'), { recursive: true, mode: 0o700 })
    const temp = `${this.configFile}.${randomUUID()}.tmp`
    await writeFile(temp, JSON.stringify([...this.entries.values()].map(entry => entry.status.config).filter(config => config.id !== removedId), null, 2) + '\n', { mode: 0o600 })
    await rename(temp, this.configFile)
  }
  async stop(): Promise<void> {
    this.closed = true
    for (const entry of this.entries.values()) entry.attempt?.abort()
    await this.tail
    for (const entry of this.entries.values()) await this.closeEntry(entry)
    this.entries.clear()
    this.approvals?.close()
  }
}
export async function apply(ctx: Context, config = {}): Promise<void> {
  await mountPlugin(ctx, listenCallback, settings.parse(config).additionalExecutionTools)
}
/** Compose with a caller-owned callback listener, including reserved loopback sockets. */
export function withCallbackListener(receiveCallback: typeof listenCallback) {
  return { name, inject, apply: (ctx: Context) => mountPlugin(ctx, receiveCallback) }
}
async function mountPlugin(ctx: Context, receiveCallback: typeof listenCallback, additionalExecutionTools: readonly string[] = []): Promise<void> {
  const service = new McpOAuth(ctx, receiveCallback, additionalExecutionTools)
  ctx.effect(() => () => service.stop(), 'mcp-oauth: connection and credential ownership')
  ctx.effect(() => ctx.typert.register({ package: '@noob9527/dsh-mcp-oauth', face: 'host', schemas: [], model: { services: [], events: [], objects: [] }, invocations: remoteInfo.descriptors }), 'mcp-oauth: host invocation descriptors')
  await service.start()
}
