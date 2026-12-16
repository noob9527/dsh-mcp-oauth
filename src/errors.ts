/** Expected failures are safe to expose without upstream response bodies. */
import { HarnessError } from '@deepseek-ai/dsh-llm'
export class OAuthMcpError extends HarnessError {
  constructor(code: string) {
    super(code === 'MCP_BEARER_TOKEN_REQUIRED'
      ? 'Edit this MCP service and supply a valid Bearer token.'
      : code === 'MCP_BEARER_FORBIDDEN'
      ? 'The Bearer token lacks permission for this operation.'
      : code === 'MCP_RESOURCE_REQUEST_FAILED'
      ? 'MCP resource request failed. Check the resource URI, cursor and access permissions.'
      : code === 'MCP_CALL_OUTCOME_UNKNOWN'
      ? 'MCP tool result is unknown (结果未知). The request may have executed; do not automatically retry. Check the server before retrying.'
      : code === 'OAUTH_LOGIN_REQUIRED'
        ? 'MCP authorization requires sign-in (需要重新登录). Open Plugins → OAuth MCP and sign in to this service.'
        : code === 'MCP_SKILL_APPROVAL_REQUIRED'
          ? 'Open Plugins → OAuth MCP and allow this skill version for the service, then load the skill again.'
          : code === 'MCP_SKILL_VERSION_CHANGED'
            ? 'The remote skill changed. Load it again to request approval for its current files.'
            : code, code)
  }
}
export function cancelled(): Error { return new DOMException('Cancelled', 'AbortError') }
