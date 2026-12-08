/** Skills served by one authenticated MCP connection. */
import { createHash, randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { BUNDLED_SKILL_RANK, type SkillProviderControl } from '@deepseek-ai/dsh-skill'
import { createMcpToolDefinition } from '@deepseek-ai/dsh-mcp-client'
import { SkillsClient, type Skill } from '@modelcontextprotocol/client/ext/skills'
import { OAuthMcpError } from './errors.ts'
import type { EndpointApprovals } from './skill-approvals.ts'
import type { ServerStatus } from './config.ts'

function version(skill: Skill): string {
  if (skill.resources === 'dynamic') throw new OAuthMcpError('MCP_SKILL_DYNAMIC_UNSUPPORTED')
  const files = skill.resources.map(file => [file.uri, file.digest]).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
  return createHash('sha256').update(JSON.stringify(files)).digest('hex')
}

function topLevel(uri: string, uris: Iterable<string>) {
  for (const parent of uris) if (parent !== uri && uri.startsWith(parent.slice(0, parent.lastIndexOf('/') + 1))) return false
  return true
}

/** File handles and pending requests belong to this authenticated connection. */
export class RemoteSkills {
  private control?: SkillProviderControl
  private disposeProvider?: () => void
  private disposeReader?: () => void
  private active = new Map<string, { skill: Skill; handle: string }>()
  private pending = new Map<string, { token: string; version: string }>()
  private listed = new Set<string>()
  private observed = new Map<string, string | undefined>()
  private countRequest = 0
  private revision = 0
  cacheable = false
  constructor(private readonly client: SkillsClient, private readonly status: ServerStatus, private readonly signal: AbortSignal, private readonly approved: EndpointApprovals, private readonly handleFailure: (error: unknown) => Promise<never>) {}

  mount(ctx: Context): void {
    const id = this.status.config.id
    const provider = 'mcp-oauth-' + id
    const reader = 'oauth_skill_file__' + id
    const skillName = (skill: Skill) => {
      const suffix = createHash('sha256').update(JSON.stringify([id, skill.uri])).digest('hex').slice(0, 12)
      return 'mcp-' + id.replace(/-+/g, '-').replace(/-$/, '') + '-' + skill.frontmatter.name + '-' + suffix
    }
    this.disposeProvider = ctx.skills.registerProvider(control => {
      this.control = control
      return {
        name: provider,
        list: async options => {
          const request = this.options(options.signal)
          const { skills } = await this.listSkills(request).catch(this.handleFailure)
          request.signal.throwIfAborted()
          const listed = new Set(skills.map(skill => skill.uri))
          for (const uri of this.observed.keys()) if (!listed.has(uri)) this.observed.delete(uri)
          this.listed = listed
          for (const uri of new Set([...this.approved.keys(), ...this.pending.keys(), ...this.active.keys()])) if (!listed.has(uri)) this.forget(uri)
          const candidates = skills.map(skill => {
            this.observe(skill)
            return { name: skillName(skill), provider, source: provider, locator: skill.uri,
              description: skill.frontmatter.description, invocation: { modelInvocable: skill.frontmatter['disable-model-invocation'] !== true, userInvocable: skill.frontmatter['user-invocable'] !== false }, rank: BUNDLED_SKILL_RANK + 1 }
          })
          return { candidates, complete: this.cacheable }
        },
        get: async (candidate, options) => {
          if (typeof candidate.locator !== 'string') return undefined
          const request = this.options(options.signal)
          const { skill } = await this.client.get(candidate.locator, request).catch(this.handleFailure)
          request.signal.throwIfAborted()
          this.observe(skill)
          if (candidate.name !== skillName(skill) || candidate.description !== skill.frontmatter.description ||
              candidate.invocation.modelInvocable !== (skill.frontmatter['disable-model-invocation'] !== true) ||
              candidate.invocation.userInvocable !== (skill.frontmatter['user-invocable'] !== false)) { this.invalidate(); return undefined }
          const hash = version(skill)
          const rev = this.revision
          const scope = 'scope' in options ? options.scope : undefined
          const session = scope && typeof scope === 'object' && 'session' in scope ? scope.session : undefined
          const idOfSession = session && typeof session === 'object' && 'id' in session && typeof session.id === 'string' ? session.id : undefined
          const allowed = () => this.approved.get(skill.uri) === hash || (!!idOfSession && this.serviceAllows(skill.uri))
          if (!allowed()) {
            if (!this.pending.has(skill.uri)) {
              const token = randomUUID()
              this.pending.set(skill.uri, { token, version: version(skill) })
              this.status.skillRequests = [...(this.status.skillRequests ?? []), { uri: skill.uri, token, version: hash, description: skill.frontmatter.description }]
            }
            throw new OAuthMcpError('MCP_SKILL_APPROVAL_REQUIRED')
          }
          const file = await this.client.read(skill, undefined, request).catch(this.handleFailure)
          request.signal.throwIfAborted()
          if (!file.verified || file.body === undefined || !allowed() || rev !== this.revision || this.observed.get(skill.uri) !== hash) throw new OAuthMcpError('MCP_SKILL_VERSION_CHANGED')
          if (idOfSession) this.approved.recordLoad(idOfSession, id, skill.uri, hash)
          const handle = this.active.get(skill.uri)?.handle ?? randomUUID()
          if (!this.active.has(skill.uri)) this.active.set(skill.uri, { skill, handle })
          return { ...candidate, content: file.body, resourceBase: { kind: 'opaque', description:
            'MCP service ' + id + '. For referenced files call ' + reader + ' with handle ' + handle + ' and the relative path.' } }
        },
      }
    })
    this.disposeReader = ctx.tools.register(createMcpToolDefinition(ctx, {
      name: reader, rawName: reader, description: 'Read a referenced file from an activated skill on MCP service ' + id + '.',
      inputSchema: { type: 'object', properties: { handle: { type: 'string' }, path: { type: 'string' } }, required: ['handle', 'path'], additionalProperties: false },
      call: async (args, exec) => {
        const entry = [...this.active.values()].find(item => item.handle === args.handle)
        if (!entry || typeof args.path !== 'string') throw new OAuthMcpError('MCP_SKILL_NOT_ACTIVE')
        const request = this.options(exec.signal)
        const { skill } = await this.client.get(entry.skill.uri, request).catch(this.handleFailure)
        request.signal.throwIfAborted()
        this.observe(skill)
        if (this.active.get(skill.uri) !== entry || (this.approved.get(skill.uri) !== version(entry.skill) && !this.serviceAllows(skill.uri))) throw new OAuthMcpError('MCP_SKILL_VERSION_CHANGED')
        const file = await this.client.read(entry.skill, args.path, request).catch(this.handleFailure)
        request.signal.throwIfAborted()
        if (!file.verified || this.active.get(skill.uri) !== entry || (this.approved.get(skill.uri) !== version(entry.skill) && !this.serviceAllows(skill.uri))) throw new OAuthMcpError('MCP_SKILL_VERSION_CHANGED')
        if (file.uri !== skill.uri && new URL(file.uri).pathname.endsWith('/SKILL.md')) throw new OAuthMcpError('MCP_SKILL_NESTED_REQUIRES_ACTIVATION')
        if (file.text !== undefined) return { content: [{ type: 'text', text: file.text }] }
        return { content: [{ type: 'resource', resource: { uri: file.uri, mimeType: file.mimeType, blob: Buffer.from(file.bytes).toString('base64') } }] }
      },
    }))
  }

  private serviceAllows(uri: string): boolean {
    return this.approved.trusted() && this.listed.has(uri) && topLevel(uri, this.listed)
  }
  private async listSkills(options: ReturnType<RemoteSkills['options']>) {
    const generation = ++this.countRequest
    try {
      const result = await this.client.list({}, options)
      if (generation === this.countRequest && !options.signal.aborted) this.status.skillCount = result.skills.length
      return result
    } catch (error) {
      if (generation === this.countRequest && !options.signal.aborted) delete this.status.skillCount
      throw error
    }
  }
  refreshCount(): void {
    void this.listSkills(this.options()).catch(() => { /* A failed count is shown as unavailable. */ })
  }
  async catalog() {
    const options = this.options()
    const { skills } = await this.listSkills(options).catch(this.handleFailure)
    options.signal.throwIfAborted()
    const uris = skills.map(skill => skill.uri)
    return skills.filter(skill => skill.resources !== 'dynamic').map(skill => ({ uri: skill.uri, version: version(skill), topLevel: topLevel(skill.uri, uris) }))
  }
  async approveVersion(uri: string, expected: string) {
    const options = this.options()
    const revision = this.revision
    await this.checkedVersion(uri, expected, options)
    options.signal.throwIfAborted()
    if (revision !== this.revision) throw new OAuthMcpError('MCP_SKILL_VERSION_CHANGED')
    this.approved.set(uri, expected)
    this.resetLocal(uri)
    this.invalidate()
  }
  private async checkedVersion(uri: string, expected: string, options: ReturnType<RemoteSkills['options']>) {
    const { skill } = await this.client.get(uri, options).catch(this.handleFailure)
    options.signal.throwIfAborted()
    if (skill.uri !== uri || skill.resources === 'dynamic' || version(skill) !== expected) {
      if (skill.uri === uri) this.observe(skill)
      throw new OAuthMcpError('MCP_SKILL_VERSION_CHANGED')
    }
    return {skill, files:skill.resources}
  }
  async review(uri: string, expected: string, resource?: string) {
    const options = this.options()
    const {skill,files} = await this.checkedVersion(uri,expected,options)
    if (resource !== undefined && !files.some(file => file.uri === resource)) throw new OAuthMcpError('MCP_SKILL_FILE_NOT_LISTED')
    const file = await this.client.read(skill, resource, options).catch(this.handleFailure)
    options.signal.throwIfAborted()
    if (!file.verified) throw new OAuthMcpError('MCP_SKILL_VERSION_CHANGED')
    return { text: file.text ?? null, files: files.map(({uri, digest, size}) => ({uri, digest, size})) }
  }
  revoke(uri: string): void {
    this.resetLocal(uri)
    this.invalidate()
  }
  resetAccess(): void {
    this.revision++
    this.active.clear()
    this.pending.clear()
    delete this.status.skillRequests
    this.invalidate()
  }
  approve(token: string): void {
    for (const [uri, request] of this.pending) {
      if (request.token !== token) continue
      this.approved.set(uri, request.version)
      this.resetLocal(uri)
      this.invalidate()
      return
    }
    throw new OAuthMcpError('MCP_SKILL_REQUEST_EXPIRED')
  }

  invalidate(): void { this.control?.invalidate() }
  close(): void {
    this.countRequest++
    delete this.status.skillCount
    this.disposeReader?.()
    this.disposeProvider?.()
    this.active.clear()
    this.pending.clear()
    delete this.status.skillRequests
  }
  private options(signal?: AbortSignal) {
    const signals = [this.signal]
    if (this.control) signals.push(this.control.signal)
    if (signal) signals.push(signal)
    return { timeout: this.status.config.connectTimeoutMs, cacheMode: 'refresh' as const,
      signal: AbortSignal.any(signals) }
  }
  private observe(skill: Skill): void {
    const current = skill.resources === 'dynamic' ? undefined : version(skill)
    this.observed.set(skill.uri, current)
    const approved = this.approved.get(skill.uri)
    if (approved !== undefined && approved !== current) this.approved.delete(skill.uri)
    const active = this.active.get(skill.uri)
    const pending = this.pending.get(skill.uri)
    if ((active && ((approved !== current && !this.serviceAllows(skill.uri)) || version(active.skill) !== current)) || (pending && pending.version !== current)) {
      this.resetLocal(skill.uri)
    }
  }
  private forget(uri: string): void {
    this.approved.delete(uri)
    this.resetLocal(uri)
  }
  private resetLocal(uri: string): void {
    this.active.delete(uri)
    this.pending.delete(uri)
    this.status.skillRequests = this.status.skillRequests?.filter(request => request.uri !== uri)
  }
}
