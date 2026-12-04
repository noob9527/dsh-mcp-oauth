/** Skills served by one authenticated MCP connection. */
import { createHash, randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { BUNDLED_SKILL_RANK, type SkillProviderControl } from '@deepseek-ai/dsh-skill'
import { createMcpToolDefinition } from '@deepseek-ai/dsh-mcp-client'
import { SkillsClient, type Skill } from '@modelcontextprotocol/client/ext/skills'
import { OAuthMcpError } from './errors.ts'
import type { ServerStatus } from './config.ts'

function version(skill: Skill): string {
  if (skill.resources === 'dynamic') throw new OAuthMcpError('MCP_SKILL_DYNAMIC_UNSUPPORTED')
  const files = skill.resources.map(file => [file.uri, file.digest]).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
  return createHash('sha256').update(JSON.stringify(files)).digest('hex')
}

/** Approval and file handles expire with their connection or a changed manifest. */
export class RemoteSkills {
  private control?: SkillProviderControl
  private disposeProvider?: () => void
  private disposeReader?: () => void
  private approved = new Map<string, string>()
  private active = new Map<string, { skill: Skill; handle: string }>()
  private pending = new Map<string, { token: string; version: string }>()
  cacheable = false
  constructor(private readonly client: SkillsClient, private readonly status: ServerStatus, private readonly signal: AbortSignal, private readonly handleFailure: (error: unknown) => Promise<never>) {}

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
          const { skills } = await this.client.list({}, request).catch(this.handleFailure)
          request.signal.throwIfAborted()
          const listed = new Set(skills.map(skill => skill.uri))
          for (const uri of new Set([...this.approved.keys(), ...this.pending.keys()])) if (!listed.has(uri)) this.forget(uri)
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
          if (this.approved.get(skill.uri) !== version(skill)) {
            if (!this.pending.has(skill.uri)) {
              const token = randomUUID()
              this.pending.set(skill.uri, { token, version: version(skill) })
              this.status.skillRequests = [...(this.status.skillRequests ?? []), { uri: skill.uri, token, description: skill.frontmatter.description }]
            }
            throw new OAuthMcpError('MCP_SKILL_APPROVAL_REQUIRED')
          }
          const file = await this.client.read(skill, undefined, request).catch(this.handleFailure)
          request.signal.throwIfAborted()
          if (!file.verified || file.body === undefined || this.approved.get(skill.uri) !== version(skill)) throw new OAuthMcpError('MCP_SKILL_VERSION_CHANGED')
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
        if (this.active.get(skill.uri) !== entry) throw new OAuthMcpError('MCP_SKILL_VERSION_CHANGED')
        const file = await this.client.read(entry.skill, args.path, request).catch(this.handleFailure)
        request.signal.throwIfAborted()
        if (!file.verified || this.active.get(skill.uri) !== entry) throw new OAuthMcpError('MCP_SKILL_VERSION_CHANGED')
        if (file.text !== undefined) return { content: [{ type: 'text', text: file.text }] }
        return { content: [{ type: 'resource', resource: { uri: file.uri, mimeType: file.mimeType, blob: Buffer.from(file.bytes).toString('base64') } }] }
      },
    }))
  }

  approve(token: string): void {
    for (const [uri, request] of this.pending) {
      if (request.token !== token) continue
      this.forget(uri)
      this.approved.set(uri, request.version)
      this.invalidate()
      return
    }
    throw new OAuthMcpError('MCP_SKILL_REQUEST_EXPIRED')
  }

  invalidate(): void { this.control?.invalidate() }
  close(): void {
    this.disposeReader?.()
    this.disposeProvider?.()
    this.approved.clear()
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
    const previous = this.approved.get(skill.uri) ?? this.pending.get(skill.uri)?.version
    if (previous && (skill.resources === 'dynamic' || previous !== version(skill))) this.forget(skill.uri)
  }
  private forget(uri: string): void {
    this.approved.delete(uri)
    this.active.delete(uri)
    this.pending.delete(uri)
    this.status.skillRequests = this.status.skillRequests?.filter(request => request.uri !== uri)
  }
}
