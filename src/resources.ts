/** Native DSH resource operations and model-visible MCP tool content. */
import { resourceLinks } from './preview.ts'
import { z } from 'zod'
import type { Client } from '@modelcontextprotocol/client'
import type { SkillsClient } from '@modelcontextprotocol/client/ext/skills'
import type { McpResourceRequest } from '@deepseek-ai/dsh-mcp-resources'
import type { McpResult } from '@deepseek-ai/dsh-mcp-client'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { OAuthMcpError } from './errors.ts'

export type RequestOptions = { signal: AbortSignal; timeout: number; maxTotalTimeout: number; resetTimeoutOnProgress: boolean }

/** Skill files must go through the approved, digest-checking reader, including custom skill roots. */
async function checkResource(uri: string, skills: SkillsClient, options: RequestOptions) {
  if (!skills.supported) return
  const target = new URL(uri)
  if (target.protocol === 'skill:' || target.pathname.endsWith('/SKILL.md')) throw new OAuthMcpError('MCP_SKILL_APPROVAL_REQUIRED')
  const { skills: entries } = await skills.list({}, options)
  if (entries.some(entry => target.href.startsWith(new URL('.', entry.uri).href))) {
    throw new OAuthMcpError('MCP_SKILL_APPROVAL_REQUIRED')
  }
}

export async function requestResource(client: Client, skills: SkillsClient, request: McpResourceRequest, options: RequestOptions) {
  if (request.method === 'resources/read') {
    await checkResource(request.uri, skills, options)
    return z.json().parse(await client.readResource({ uri: request.uri }, options))
  }
  const params = request.cursor === undefined ? undefined : { cursor: request.cursor }
  const page = request.method === 'resources/list'
    ? await client.listResources(params, options)
    : await client.listResourceTemplates(params, options)
  return z.json().parse(page)
}

type Block = McpResult['content'][number]

function blocks(value: Block) {
  return value && typeof value === 'object' && !Array.isArray(value) && Array.isArray(value.content) ? value.content : []
}

function resourceText(block: Block, server: string) {
  if (!block || typeof block !== 'object' || Array.isArray(block)) return
  if (block.type === 'resource_link') {
    const { name, uri, description, mimeType } = block
    return 'Resource link: ' + JSON.stringify({ server, name, uri, description, mimeType })
  }
  if (block.type === 'resource') {
    const file = block.resource
    if (file && typeof file === 'object' && !Array.isArray(file)) {
      const { uri, mimeType, text } = file
      return 'Embedded resource: ' + JSON.stringify({ uri, mimeType, text: text ?? '[binary resource]' })
    }
  }
}

/** Keep raw blocks for programmatic callers and preserve DSH's execution-bound image projection. */
export function renderResources(tool: ToolDefinition, server: string): ToolDefinition {
  const { output } = tool
  return {
    ...tool,
    output: {
      ...output,
      presentationMeta(args, value) {
        const links = resourceLinks(value)
        const prior = output.presentationMeta?.(args, value) ?? null
        if (!links.length) return prior
        return { ...(prior && typeof prior === 'object' && !Array.isArray(prior) ? prior : {}), oauthResources: { server, links } }
      },
      render(args, value) {
        if (!value || typeof value !== 'object' || Array.isArray(value)) return output.render(args, value)
        const content = blocks(value)
        // Native image admission checks the unmodified fallback before returning attachments.
        if (content.some(block => block && typeof block === 'object' && !Array.isArray(block) && block.type === 'image')) {
          return output.render(args, value)
        }
        return output.render(args, { ...value, content: content.map(block => {
          const text = resourceText(block, server)
          return text ? { type: 'text', text } : block
        }) })
      },
    },
    projectContent(exec, result) {
      const images = tool.projectContent?.(exec, result)
      if (!images || result.isError) return images
      const details = blocks(result.value).flatMap(block => {
        const text = resourceText(block, server)
        return text ? [{ type: 'text' as const, text }] : []
      })
      return [...images, ...details]
    },
  }
}
