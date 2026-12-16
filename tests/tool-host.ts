/** Mount the published services required by the selected DSH tool registry. */
import type { Context } from '@deepseek-ai/cordis'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import Tools from '@deepseek-ai/dsh-tools'

export async function mountTools(ctx: Context) {
  const needsRegistry = 'inject' in SystemPrompt && Array.isArray(SystemPrompt.inject) && SystemPrompt.inject.includes('sessionProjections')
  if (needsRegistry) {
    // The compatibility fixture installs these packages only for DSH 0.3.x.
    for (const name of ['@deepseek-ai/dsh-session-data-persisted', '@deepseek-ai/dsh-session-projection']) {
      await ctx.plugin((await import(name)).default)
    }
  }
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(Tools)
  if (needsRegistry) {
    const registry = '@deepseek-ai/dsh-tool-registry-native'
    await ctx.plugin(await import(registry))
  }
  if (!ctx.tools) throw new Error('DSH tool registry did not start')
}
