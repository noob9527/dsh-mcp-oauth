/** Public configuration and wire-safe status schemas. */
import { z } from 'zod'

const endpoint = z.string().url().refine(value => {
  if (!URL.canParse(value)) return false
  const url = new URL(value)
  return !url.username && !url.password && !url.hash && (url.protocol === 'https:' ||
    url.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname))
}, 'Use HTTPS, or HTTP on loopback, without user information or fragments.')
const duration = z.number().int().min(100).max(3_600_000)
export const bearerTokenSchema = z.string().min(1).max(8192).regex(/^[A-Za-z0-9._~+/-]+=*$/)
export const serverSchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/),
  label: z.string().min(1).max(100),
  url: endpoint,
  authMode: z.enum(['oauth', 'bearer']).default('oauth'),
  enabled: z.boolean().default(true),
  mode: z.enum(['auto', 'cimd', 'preregistered', 'dcr']).default('auto'),
  clientId: z.string().max(2048).default(''),
  metadataUrl: z.union([z.literal(''), z.string().url().refine(value => {
    if (!URL.canParse(value)) return false
    const url = new URL(value)
    return url.protocol === 'https:' && url.pathname !== '/' && !url.username && !url.password && !url.hash
  })]).default(''),
  callbackMode: z.enum(['local', 'remote', 'manual']).default('local'),
  callbackPort: z.number().int().min(1).max(65535).default(6274),
  redirectUrl: z.string().url().default('http://127.0.0.1/oauth/callback'),
  scope: z.string().max(2048).default(''),
  connectTimeoutMs: duration.default(30_000),
  authTimeoutMs: duration.default(300_000),
  toolTimeoutMs: duration.default(600_000),
  refreshSkewMs: z.number().int().min(0).max(300_000).default(60_000),
  reconnectAttempts: z.number().int().min(0).max(20).default(5),
  reconnectMaxDelayMs: duration.default(30_000),
}).strict().superRefine((value, ctx) => {
  if (value.authMode === 'bearer') return
  if (value.mode === 'cimd' && !value.metadataUrl) ctx.addIssue({ code: 'custom', path: ['metadataUrl'], message: 'CIMD requires a metadata document URL.' })
  if (value.mode === 'preregistered' && !value.clientId) ctx.addIssue({ code: 'custom', path: ['clientId'], message: 'Pre-registration requires a client ID.' })

  let redirect: URL
  try { redirect = new URL(value.redirectUrl) }
  catch { return }
  const clean = redirect.pathname !== '/' && !redirect.search && !redirect.hash && !redirect.username && !redirect.password
  const https = redirect.protocol === 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(redirect.hostname)
  const loopback = redirect.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(redirect.hostname)
  const manualLoopback = loopback && redirect.port !== '0'
  const valid = value.callbackMode === 'remote' ? https : value.callbackMode === 'manual' ? https || manualLoopback : loopback
  if (!clean || !valid) ctx.addIssue({ code: 'custom', path: ['redirectUrl'], message: 'Use HTTPS for remote callbacks; local callbacks require a loopback HTTP URL with a path; omit the port for automatic allocation. Manual mode accepts HTTPS or a loopback HTTP callback with an optional port.' })
})
export type ServerConfig = z.infer<typeof serverSchema>
export const skillVersionSchema = z.object({ uri: z.string(), version: z.string() })
export const catalogItemSchema = skillVersionSchema.extend({ topLevel: z.boolean() })
export const reviewSchema = z.object({ text: z.string().nullable(), files: z.array(z.object({ uri: z.string(), digest: z.string(), size: z.number() })) })
export const statusSchema = z.object({
  config: serverSchema,
  authentication: z.enum(['required', 'authorizing', 'authorized']),
  connection: z.enum(['disabled', 'disconnected', 'connecting', 'connected', 'failed']),
  toolUpdates: z.object({
    state: z.enum(['active', 'interrupted', 'unsupported']),
    protocol: z.string().optional(), count: z.number().int().nonnegative(),
    lastNotification: z.number().optional(), lastSync: z.number().optional(),
  }).optional(),
  toolCount: z.number().int(),
  skillCount: z.number().int().nonnegative().optional(),
  supportsSkills: z.boolean().optional(),
  serviceSkillApproval: z.boolean().optional(),
  approvedSkills: z.array(skillVersionSchema).optional(),
  skillRequests: z.array(z.object({ uri: z.string(), token: z.string(), version: z.string().optional(), description: z.string() })).optional(),
  error: z.string(),
  authorizationUrl: z.string(),
})
export type ServerStatus = z.infer<typeof statusSchema>
export const actionSchema = z.enum(['login', 'cancel', 'reconnect', 'clear', 'remove'])
export type Action = z.infer<typeof actionSchema>
