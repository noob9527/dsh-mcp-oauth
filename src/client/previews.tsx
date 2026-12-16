/** Turn-level resource actions preserve the default DSH tool views. */
import { useEffect, useState } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { PropsLocale, SessionIdOf } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { ToolCallBlock } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { Button, MarkdownText } from '@deepseek-ai/dsh-client-ui-primitives'
import { previewContents, previewMeta, previewTarget, previewText, type PreviewTarget } from '../preview.ts'

type Labels = PropsLocale<'mcp.oauth'>
type Invoke = (method: 'previewResource', input: object, signal: AbortSignal) => Promise<unknown>
declare module '@deepseek-ai/dsh-client-ui-sidebar-right/client' {
  interface SidebarRightTabParamsMap { 'mcp-oauth-resource': PreviewTarget }
}
const id = 'mcp-oauth-resource'

function Reader({ item, invoke, t }: Labels & { item: PreviewTarget; invoke: Invoke }) {
  const [attempt, retry] = useState(0)
  const [result, set] = useState<ReturnType<typeof previewContents.parse> | 'previewError' | 'notText'>()
  useEffect(() => {
    const controller = new AbortController()
    const { server, session, callId, uri } = item
    void invoke('previewResource', { id: server, session, callId, uri }, controller.signal)
      .then(value => { if (!controller.signal.aborted) set(previewContents.parse(value)) })
      .catch(error => {
        if (!controller.signal.aborted) set(error instanceof Error && error.message === 'MCP_RESOURCE_NOT_TEXT' ? 'notText' : 'previewError')
      })
    return () => controller.abort()
  }, [item.server, item.session, item.callId, item.uri, attempt])
  const labels = { code: { copyLabel: t('copyCode'), copiedLabel: t('copiedCode') }, footnotes: t('footnotes') }
  return <article style={{ height: '100%', boxSizing: 'border-box', overflow: 'auto', overflowWrap: 'anywhere', padding: 16 }}>
    <h3>{item.name}</h3>
    <small>{item.server} · {item.uri}</small>
    {item.description && <p>{item.description}</p>}
    <hr />
    {!result ? <p role="status">{t('loading')}</p> : typeof result === 'string'
      ? <div role="alert">{t(result)} <Button size="sm" onClick={() => { set(undefined); retry(attempt + 1) }}>{t('retryPreview')}</Button></div>
      : result.map((part, index) => {
        const view = previewText(part.text, part.mimeType ?? item.mimeType)
        return view.markdown ? <MarkdownText key={index} text={view.text} labels={labels} />
          : <pre key={index} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{view.text}</pre>
      })}
  </article>
}

function collect(block: ToolCallBlock, session: string, items: Map<string, PreviewTarget>) {
  if ('kind' in block && block.kind === 'tool-result' && !block.isError && block.meta && typeof block.meta === 'object' && 'oauthResources' in block.meta) {
    const meta = previewMeta.safeParse(block.meta.oauthResources)
    if (meta.success) {
      const { server, links } = meta.data
      for (const link of links) items.set(JSON.stringify([server, link.uri]), { ...link, server, session, callId: block.callId })
    }
  }
  for (const child of block.subCalls) collect(child, session, items)
}

export function registerPreviews(ctx: Context, invoke: Invoke) {
  ctx.inject(['sidebarRightTabs', 'sidebarRight', 'uiConversation', 'sessions', 'slots', 'locale'], c => {
    const title = c.locale.bind('mcp.oauth')
    c.effect(() => c.sidebarRightTabs.register({ id, kind: id, title: () => title('resources') }))
    c.slots.inject('sidebar.right.pane.tab', () => c.slots.register({
      name: 'sidebar.right.pane.tab', key: id, locale: 'mcp.oauth',
    }, ({ useTabInfo, t }) => {
      const item = previewTarget.safeParse(useTabInfo().tab.navigation.params)
      return item.success ? <Reader key={JSON.stringify(item.data)} item={item.data} invoke={invoke} t={t} /> : <p>{t('previewError')}</p>
    }))
    c.slots.inject('conversation.chat.turnTail', () => c.slots.register({
      name: 'conversation.chat.turnTail', id, locale: 'mcp.oauth',
      inject: (session: SessionIdOf) => {
        const chat = c.uiConversation.binding(session).target('chat')
        return {
          session,
          keyedHooks: { resourceCalls: (turn: string) => {
            const snapshot = chat.getSnapshot()
            if (!snapshot) throw new Error('MCP_CHAT_UNAVAILABLE')
            return snapshot.nodes.turnDataSource(Number(turn), 'tool-call')
          } },
          preview: (item: PreviewTarget) => c.sidebarRight.openTab(id, { params: item }),
        }
      },
    }, ({ turn, useResourceCalls, preview, session, t }) => {
      const items = new Map<string, PreviewTarget>()
      for (const { root } of useResourceCalls(String(turn.turn)) ?? []) collect(root, session, items)
      if (!items.size) return null
      return <div role="group" aria-label={t('resources')} style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {Array.from(items, ([key, item]) => <Button key={key} size="sm" title={item.uri} onClick={() => preview(item)}>
          {t('preview')} {item.name || item.uri}
        </Button>)}
      </div>
    }))
  })
}
