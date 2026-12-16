/** Strict, shared Remote descriptors; service lists omit credentials. */
import { previewContents } from './preview.ts'
import { z } from 'zod'
import { createTypertRemoteInfo, type TypertRemoteCodecSpec, type TypertRemoteMethodSpec } from '@deepseek-ai/dsh-typert-protocol'
import { bearerTokenSchema, serverSchema, statusSchema, actionSchema, catalogItemSchema, reviewSchema } from './config.ts'

function codec(schema: z.ZodType): TypertRemoteCodecSpec {
  return { mode: 'strict', typeSymbol: '@noob9527/dsh-mcp-oauth#value', create: () => schema }
}
function method(parameters: [string, z.ZodType][], result: z.ZodType): TypertRemoteMethodSpec {
  return { service: 'mcpOAuth', invocation: { kind: 'direct' }, parameters: parameters.map(([name, schema]) => ({ name, source: 'json', ...(schema.safeParse(undefined).success ? { acceptsUndefined: true as const } : {}), codec: codec(schema), strictCodec: codec(schema) })), result: codec(result) }
}
export const remoteInfo = createTypertRemoteInfo({ package: '@noob9527/dsh-mcp-oauth', methods: {
  'mcpOAuth/readBearerToken': method([['id', z.string()], ['url', z.string()]], z.string()),
  'mcpOAuth/previewResource': method([['id', z.string()], ['session', z.string()], ['callId', z.string()], ['uri', z.string()]], previewContents),
  'mcpOAuth/list': method([], z.array(statusSchema)),
  'mcpOAuth/save': method([['config', serverSchema], ['secret', z.string().max(8192).optional()], ['bearerToken', bearerTokenSchema.optional()]], z.null()),
  'mcpOAuth/submitResponse': method([['id', z.string().max(32)], ['response', z.string().min(1).max(16384)]], z.null()),
  'mcpOAuth/setServiceSkillApproval': method([['id', z.string()], ['url', z.string()], ['enabled', z.boolean()]], z.null()),
  'mcpOAuth/skillCatalog': method([['id', z.string()], ['url', z.string()]], z.array(catalogItemSchema)),
  'mcpOAuth/reviewSkill': method([['id', z.string()], ['url', z.string()], ['uri', z.string()], ['version', z.string()], ['resource', z.string().optional()]], reviewSchema),
  'mcpOAuth/revokeSkill': method([['id', z.string()], ['url', z.string()], ['uri', z.string()], ['version', z.string()]], z.null()),
  'mcpOAuth/approveVersion': method([['id', z.string()], ['url', z.string()], ['uri', z.string()], ['version', z.string()]], z.null()),
  'mcpOAuth/approveSkill': method([['id', z.string()], ['token', z.uuid()]], z.null()),
  'mcpOAuth/act': method([['id', z.string()], ['action', actionSchema]], z.null()),
} }, z)
