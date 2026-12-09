/** Registration-dependent callback visibility for the settings form. */
import { serverSchema, type ServerConfig } from '../config.ts'

/**
 * Validate settings for saving without the metadata URL unused by DCR or pre-registration.
 * @param config Current form values; the draft is not mutated.
 * @returns Validated settings or field validation issues.
 */
export function parseServiceForm(config: ServerConfig) {
  return serverSchema.safeParse({
    ...config,
    ...(config.authMode === 'bearer' ? { mode: 'auto', clientId: '', callbackMode: 'local', redirectUrl: 'http://127.0.0.1/oauth/callback', scope: '' } : {}),
    metadataUrl: config.authMode === 'bearer' || config.mode === 'dcr' || config.mode === 'preregistered' ? '' : config.metadataUrl,
  })
}

export const defaultMetadataUrl = 'https://noob9527.github.io/dsh-mcp-oauth/oauth/client-metadata.json'
/** Whether the hosted document is selected by the current registration settings. */
export function usesDefaultMetadata(config: ServerConfig): boolean {
  return config.metadataUrl === defaultMetadataUrl &&
    (config.mode === 'cimd' || config.mode === 'auto' && !config.clientId)
}
/** Whether the callback address can be edited for the selected mode. */
export function showsCallbackUrl(config: ServerConfig): boolean {
  return config.callbackMode !== 'local' && !usesDefaultMetadata(config)
}
/** Switching to local restores a loopback address without rewriting an existing local address. */
export function changeCallbackMode(config: ServerConfig, callbackMode: ServerConfig['callbackMode']): ServerConfig {
  const redirect = URL.canParse(config.redirectUrl) ? new URL(config.redirectUrl) : undefined
  const local = redirect?.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(redirect.hostname)
  return { ...config, callbackMode, redirectUrl: callbackMode === 'local' && !local ? 'http://127.0.0.1/oauth/callback' : config.redirectUrl }
}

/** Field-specific guidance for the values accepted by the settings schema. */
export function validateServiceForm(config: ServerConfig, duplicateId: boolean) {
  const parsed = parseServiceForm(config)
  const errors: Partial<Record<keyof ServerConfig, import('./locales.ts').Key>> = {}
  const hints = {
    id: 'invalidId', label: 'invalidLabel', url: 'invalidEndpoint',
    clientId: config.clientId ? 'invalidLength' : 'requiredClientId',
    scope: 'invalidLength', metadataUrl: 'invalidMetadata', callbackPort: 'invalidPort',
    redirectUrl: config.callbackMode === 'manual' ? 'invalidManualCallback' : config.callbackMode === 'remote' ? 'invalidRemoteCallback' : 'invalidLocalCallback',
    connectTimeoutMs: 'invalidDuration', authTimeoutMs: 'invalidDuration', toolTimeoutMs: 'invalidDuration',
    reconnectMaxDelayMs: 'invalidDuration', reconnectAttempts: 'invalidAttempts', refreshSkewMs: 'invalidSkew',
  } as const
  for (const field of Object.keys(hints) as (keyof typeof hints)[]) {
    if (!parsed.success && parsed.error.issues.some(issue => issue.path[0] === field)) errors[field] = hints[field]
  }
  if (duplicateId) errors.id = 'duplicateId'
  if (config.authMode === 'oauth' && usesDefaultMetadata(config) && config.callbackMode !== 'local') {
    delete errors.redirectUrl
    errors.callbackMode = 'defaultCallbackHelp'
  }
  return { parsed, errors }
}
