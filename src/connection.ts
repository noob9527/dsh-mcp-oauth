/** Connection ownership, tool admission and bounded reconnection. */
import { resourceLinks, previewContents } from './preview.ts'
import { setTimeout as delay } from 'node:timers/promises'
import { createHash } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { type McpSubscription, Client, InsufficientScopeError, StreamableHTTPClientTransport, UnauthorizedError, SdkHttpError, SdkErrorCode } from '@modelcontextprotocol/client'
import { createMcpToolDefinition } from '@deepseek-ai/dsh-mcp-client'
import { SkillsClient, SKILLS_EXTENSION_ID } from '@modelcontextprotocol/client/ext/skills'
import type { EndpointApprovals } from './skill-approvals.ts'
import { renderResources, requestResource, type RequestOptions } from './resources.ts'
import { RemoteSkills } from './skills.ts'
import type { Provider } from './provider.ts'
import type { ServerStatus } from './config.ts'
import { OAuthMcpError } from './errors.ts'

export function toolName(server: string, raw: string): string {
  const name = `mcp__${server}__${raw}`
  if (name.length <= 64 && /^[a-zA-Z0-9_-]+$/.test(name)) return name
  return name.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 51) + '_' + createHash('sha256').update(JSON.stringify([server, raw])).digest('hex').slice(0, 12)
}
export class Connection {
  private resourceReader?: (uri: string, signal: AbortSignal) => ReturnType<typeof requestResource>
  private disposeResourceMount?: () => void
  private disposeSkillMount?: () => void
  private skills?: RemoteSkills
  private client?: Client
  private abort?: AbortController
  private registrations: (() => void)[] = []
  private pending?: Promise<void>
  private timer?: ReturnType<typeof setTimeout>
  private disposed = false
  private subscriptionTask?: Promise<void>
  private attempts = 0
  private calls = new Set<Promise<unknown>>()
  private retiring = new Set<Promise<void>>()
  private sync: Promise<void> = Promise.resolve()
  constructor(private readonly ctx: Context, private readonly provider: Provider, private readonly status: ServerStatus, private readonly approvals: EndpointApprovals) {}
  connect(): Promise<void> {
    if (this.disposed) return Promise.resolve()
    if (this.pending) return this.pending
    if (this.status.connection === 'connected') return Promise.resolve()
    this.pending = this.open().finally(() => { this.pending = undefined })
    return this.pending
  }
  private get authenticationError() {
    return this.provider.config.authMode === 'bearer' ? 'MCP_BEARER_TOKEN_REQUIRED' : 'OAUTH_LOGIN_REQUIRED'
  }
  private forbidden(error: unknown): boolean {
    return this.provider.config.authMode === 'bearer' && (error instanceof InsufficientScopeError || error instanceof SdkHttpError && error.status === 403)
  }
  private async open(): Promise<void> {
    const config = this.provider.config
    clearTimeout(this.timer); this.timer = undefined
    this.status.connection = 'connecting'; this.status.error = ''
    const client = new Client({ name: '@noob9527/dsh-mcp-oauth', version: '0.2.0-rc.10' }, {
      capabilities: { extensions: { [SKILLS_EXTENSION_ID]: {} } },
      versionNegotiation: { mode: 'auto' },
      listChanged: { resources: {
        autoRefresh: false, debounceMs: 0, onChanged: () => {
          if (client === this.client) { this.skills?.invalidate(); this.skills?.refreshCount() }
        },
      }, tools: {
        autoRefresh: false,
        debounceMs: 0,
        onChanged: () => {
          if (client !== this.client || this.disposed) return
          const updates = this.status.toolUpdates
          if (updates) { updates.count++; updates.lastNotification = Date.now() }
          void this.synchronize(client).then(() => {
            if (client === this.client && this.status.error === 'MCP_TOOL_LIST_FAILED') this.status.error = ''
          }, error => {
            if (client !== this.client || this.disposed) return
            if (client.getProtocolEra() !== 'modern' || isRegistrationFailure(error)) {
              return this.retire(client, 'MCP_TOOL_LIST_FAILED', true)
            }
            if (!this.status.error) this.status.error = 'MCP_TOOL_LIST_FAILED'
          })
        },
      } },
    })
    const abort = new AbortController()
    this.client = client; this.abort = abort
    const transport = new StreamableHTTPClientTransport(new URL(config.url), { authProvider: this.provider.transportAuth,
      ...(config.authMode === 'bearer' ? { redirectPolicy: 'follow' as const, requestInit: { redirect: 'error' as const }, onInsufficientScope: 'throw' as const } : {}),
    })
    const lost = () => {
      if (this.disposed || client !== this.client) return
      void this.retire(client, 'MCP_DISCONNECTED', true)
    }
    client.onclose = lost
    client.onerror = () => { /* Individual request failures are reported by their caller. */ }
    try {
      await client.connect(transport, { timeout: config.connectTimeoutMs, signal: abort.signal })
      const capabilities = client.getServerCapabilities()
      if (this.disposed || client !== this.client) return
      this.status.toolUpdates = {
        protocol: client.getNegotiatedProtocolVersion(), count: 0,
        state: !capabilities?.tools?.listChanged ? 'unsupported'
          : client.getProtocolEra() !== 'modern' || client.autoOpenedSubscription?.honoredFilter.toolsListChanged ? 'active' : 'interrupted',
      }
      if (capabilities?.tools) await this.synchronize(client)
      if (this.disposed || client !== this.client) return
      const skills = new SkillsClient(client)
      if (capabilities?.resources) {
        const request = (input: Parameters<typeof requestResource>[2], signal: AbortSignal) =>
          this.runRequest(client, signal, 'resource', options => requestResource(client, skills, input, options))
        this.resourceReader = (uri, signal) => request({ method: 'resources/read', uri }, signal)
        const mount = this.ctx.inject(['mcpResources'], scoped => {
          scoped.mcpResources.register(config.id, { request: (input, exec) => request(input, exec.signal) })
        })
        this.disposeResourceMount = () => { void mount.dispose() }
        await mount
        if (this.disposed || client !== this.client) return
      }
      if (skills.supported) {
        const mount = this.ctx.inject(['skills', 'tools'], scoped => {
          const remote = new RemoteSkills(skills, this.status, abort.signal, this.approvals, async error => {
            if (this.forbidden(error)) throw new OAuthMcpError('MCP_BEARER_FORBIDDEN')
            if (isAuthenticationError(error) || error instanceof OAuthMcpError && error.code === 'OAUTH_LOGIN_REQUIRED') {
              await this.retire(client, this.authenticationError, false)
              throw new OAuthMcpError(this.authenticationError)
            }
            throw error
          })
          this.skills = remote
          scoped.effect(() => () => {
            remote.close()
            if (this.skills === remote) this.skills = undefined
          }, 'mcp-oauth: remote skills')
          remote.cacheable = client.getProtocolEra() === 'modern'
            ? !!client.autoOpenedSubscription?.honoredFilter.resourcesListChanged : !!capabilities?.resources?.listChanged
          remote.mount(scoped)
          remote.refreshCount()
        })
        this.disposeSkillMount = () => { void mount.dispose() }
        await mount
        if (this.disposed || client !== this.client) return
      }
      this.status.supportsSkills = skills.supported
      this.status.connection = 'connected'; this.status.error = ''; this.attempts = 0
      if (client.getProtocolEra() === 'modern' && (capabilities?.tools?.listChanged || client.autoOpenedSubscription || capabilities?.resources?.listChanged)) {
        this.subscriptionTask = this.maintainSubscription(client, abort.signal, client.autoOpenedSubscription)
      }
    } catch (error) {
      if (this.disposed || client !== this.client) return
      this.client = undefined; client.onclose = undefined
      this.withdraw(); abort.abort()
      await client.close().catch(() => {})
      if (this.disposed) return
      this.status.connection = 'failed'
      this.status.error = this.forbidden(error) ? 'MCP_BEARER_FORBIDDEN' : isAuthenticationError(error) ? this.authenticationError : error instanceof OAuthMcpError ? error.code : 'MCP_CONNECT_FAILED'
      if (this.status.error === this.authenticationError) await this.requireLogin()
      else if (!this.forbidden(error)) this.schedule()
    }
  }
  /** A lost notification stream leaves the client's independent HTTP tool calls usable. */
  private async maintainSubscription(client: Client, signal: AbortSignal, subscription?: McpSubscription): Promise<void> {
    const { reconnectAttempts, reconnectMaxDelayMs, connectTimeoutMs } = this.provider.config
    const capabilities = client.getServerCapabilities()
    const filter = { ...(capabilities?.tools?.listChanged && { toolsListChanged: true }),
      ...(capabilities?.resources?.listChanged && { resourcesListChanged: true }) }
    let attempts = 0
    while (!signal.aborted) {
      if (filter.toolsListChanged && this.status.toolUpdates) this.status.toolUpdates.state = subscription?.honoredFilter.toolsListChanged ? 'active' : 'interrupted'
      if (this.skills) this.skills.cacheable = !!subscription?.honoredFilter.resourcesListChanged
      if (subscription && (subscription.honoredFilter.toolsListChanged || (!filter.toolsListChanged && subscription.honoredFilter.resourcesListChanged))) {
        const since = performance.now()
        const cause = await subscription.closed
        if (signal.aborted || cause === 'local') return
        if (performance.now() - since >= reconnectMaxDelayMs) attempts = 0
      } else if (subscription) {
        await subscription.close()
      }
      if (signal.aborted) return
      if (this.skills) { this.skills.cacheable = false; this.skills.invalidate() }
      if (filter.toolsListChanged && this.status.toolUpdates) this.status.toolUpdates.state = 'interrupted'
      this.status.error = 'MCP_TOOL_CATALOG_STALE'
      if (attempts >= reconnectAttempts) return
      subscription = undefined
      try {
        await delay(Math.min(1000 * 2 ** attempts++, reconnectMaxDelayMs), undefined, { signal })
        subscription = await client.listen(filter, { signal, timeout: connectTimeoutMs })
        if (subscription.honoredFilter.resourcesListChanged) { this.skills?.invalidate(); this.skills?.refreshCount() }
        if (subscription.honoredFilter.toolsListChanged || (!filter.toolsListChanged && subscription.honoredFilter.resourcesListChanged)) {
          if (subscription.honoredFilter.toolsListChanged) await this.synchronize(client)
          if (!signal.aborted) this.status.error = ''
        }
      } catch (error) {
        if (signal.aborted) return
        if (isRegistrationFailure(error)) {
          await this.retire(client, 'MCP_TOOL_REGISTRATION_FAILED', true)
          return
        }
        await subscription?.close()
        subscription = undefined
      }
    }
  }
  private runRequest<T>(client: Client, signal: AbortSignal, kind: 'resource' | 'tool',
    run: (options: RequestOptions) => Promise<T>): Promise<T> {
    const operation = (async () => {
      if (this.disposed || client !== this.client || !this.abort) throw new OAuthMcpError('MCP_DISCONNECTED')
      const timeout = this.provider.config.toolTimeoutMs
      try {
        return await run({ signal: AbortSignal.any([signal, this.abort.signal]), timeout, maxTotalTimeout: timeout, resetTimeoutOnProgress: false })
      } catch (error) {
        signal.throwIfAborted()
        if (this.forbidden(error)) throw new OAuthMcpError('MCP_BEARER_FORBIDDEN')
        if (isAuthenticationError(error) || error instanceof OAuthMcpError && error.code === 'OAUTH_LOGIN_REQUIRED') {
          await this.retire(client, this.authenticationError, false)
          throw new OAuthMcpError(this.authenticationError)
        }
        if (error instanceof OAuthMcpError) throw error
        if (kind === 'resource') throw new OAuthMcpError('MCP_RESOURCE_REQUEST_FAILED')
        await this.retire(client, 'MCP_CALL_OUTCOME_UNKNOWN', true)
        throw new OAuthMcpError('MCP_CALL_OUTCOME_UNKNOWN')
      }
    })()
    this.calls.add(operation)
    void operation.finally(() => this.calls.delete(operation)).catch(() => {})
    return operation
  }
  private synchronize(client: Client): Promise<void> {
    const task = this.sync.then(async () => {
      const tools = []
      let cursor: string | undefined
      const seen = new Set<string>()
      do {
        const page = await client.listTools(cursor ? { cursor } : undefined, { cacheMode: 'refresh', timeout: this.provider.config.connectTimeoutMs, signal: this.abort?.signal })
        tools.push(...page.tools)
        cursor = page.nextCursor
        if (cursor && seen.has(cursor)) throw new OAuthMcpError('MCP_INVALID_TOOL_LIST')
        if (cursor) seen.add(cursor)
      } while (cursor)
      if (this.disposed || client !== this.client) return
      const names = new Set<string>()
      const definitions = tools.map(tool => {
        const name = toolName(this.provider.config.id, tool.name)
        if (names.has(name)) throw new OAuthMcpError('MCP_TOOL_NAME_CONFLICT')
        names.add(name)
        if (tool.execution?.taskSupport === 'required') throw new OAuthMcpError('MCP_TASKS_UNSUPPORTED')
        return renderResources(createMcpToolDefinition(this.ctx, {
          name, rawName: tool.name, description: tool.description ?? tool.name,
          inputSchema: tool.inputSchema, outputSchema: tool.outputSchema,
          call: async (args, execution) => {
            const result = await this.runRequest(client, execution.signal, 'tool',
              options => client.callTool({ name: tool.name, arguments: args }, options))
            if (execution.agent && !result.isError) {
              for (const { uri } of resourceLinks(result)) {
                this.approvals.recordLink(execution.agent.session.id, execution.callId, this.provider.config.id, uri)
              }
            }
            return result
          },
        }), this.provider.config.id)
      })
      this.unregister()
      try { for (const definition of definitions) this.registrations.push(this.ctx.tools.register(definition)) }
      catch { this.unregister(); throw new OAuthMcpError('MCP_TOOL_REGISTRATION_FAILED') }
      this.status.toolCount = definitions.length
      if (this.status.toolUpdates) this.status.toolUpdates.lastSync = Date.now()
    })
    this.sync = task.catch(() => { /* The caller handles this refresh; keep later refreshes runnable. */ })
    return task
  }
  private async retire(client: Client, code: string, retry: boolean): Promise<void> {
    if (this.disposed || client !== this.client) return
    this.client = undefined; client.onclose = undefined
    this.withdraw(); this.abort?.abort()
    this.status.connection = 'failed'; this.status.error = code
    if (!retry) await this.requireLogin()
    const task = client.close().catch(() => { /* The failed generation has already been withdrawn. */ })
    this.retiring.add(task)
    try { await task } finally { this.retiring.delete(task) }
    if (retry) {
      await this.pending
      if (!this.client) this.schedule()
    }
  }
  private async requireLogin(): Promise<void> {
    this.status.authentication = 'required'
    try { await this.provider.requireLogin() }
    catch { this.ctx.logger?.warn('Could not persist the OAuth sign-in requirement') }
  }
  private schedule(): void {
    if (this.disposed || this.timer || this.attempts >= this.provider.config.reconnectAttempts) return
    const delay = Math.min(1000 * 2 ** this.attempts++, this.provider.config.reconnectMaxDelayMs)
    this.timer = setTimeout(() => {
      this.timer = undefined
      void this.connect()
    }, delay)
  }
  async previewResource(session: string, callId: string, uri: string, signal: AbortSignal) {
    if (!this.resourceReader) throw new OAuthMcpError('MCP_DISCONNECTED')
    if (!this.approvals.hasLink(session, callId, this.provider.config.id, uri)) throw new OAuthMcpError('MCP_RESOURCE_UNKNOWN')
    const result = await this.resourceReader(uri, signal)
    const parsed = previewContents.safeParse(result && typeof result === 'object' && !Array.isArray(result) && result.contents)
    if (!parsed.success) throw new OAuthMcpError('MCP_RESOURCE_NOT_TEXT')
    return parsed.data
  }
  approveVersion(uri: string, version: string) { return this.reviewConnection().approveVersion(uri, version) }
  skillCatalog() { return this.reviewConnection().catalog() }
  reviewSkill(uri: string, version: string, resource?: string) { return this.reviewConnection().review(uri, version, resource) }
  private reviewConnection() {
    if (!this.skills) throw new OAuthMcpError('MCP_SKILL_NOT_CONNECTED')
    return this.skills
  }
  revokeSkill(uri: string) { this.skills?.revoke(uri) }
  resetSkillAccess(): void { this.skills?.resetAccess() }
  approveSkill(token: string): void {
    if (!this.skills) throw new OAuthMcpError('MCP_SKILL_REQUEST_EXPIRED')
    this.skills.approve(token)
  }
  private withdraw(): void {
    delete this.status.toolUpdates
    delete this.status.skillCount
    this.status.supportsSkills = false
    this.resourceReader = undefined
    this.disposeResourceMount?.()
    this.disposeResourceMount = undefined
    this.disposeSkillMount?.()
    this.disposeSkillMount = undefined
    this.unregister()
  }
  private unregister(): void { for (const dispose of this.registrations.splice(0)) dispose(); this.status.toolCount = 0 }
  async close(): Promise<void> {
    this.disposed = true; clearTimeout(this.timer); this.withdraw(); this.abort?.abort()
    if (this.client) { this.client.onclose = undefined; await this.client.close().catch(() => {}) }
    await this.pending; await this.subscriptionTask; await this.sync
    await Promise.allSettled([...this.calls, ...this.retiring])
    this.status.connection = this.provider.config.enabled ? 'disconnected' : 'disabled'
  }
}

/** SDK transport represents an exhausted 401 retry as an HTTP authentication error. */
function isAuthenticationError(error: unknown): boolean {
  return error instanceof UnauthorizedError || error instanceof SdkHttpError && error.code === SdkErrorCode.ClientHttpAuthentication
}

function isRegistrationFailure(error: unknown): boolean {
  return error instanceof OAuthMcpError && error.code === 'MCP_TOOL_REGISTRATION_FAILED'
}
