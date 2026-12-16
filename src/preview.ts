/** Only structured MCP links are eligible for user-initiated preview. */
import { z } from 'zod'

const link = z.object({
  name: z.string(), uri: z.string().min(1), description: z.string().optional(), mimeType: z.string().optional(),
})
export const previewMeta = z.object({ server: z.string(), links: z.array(link) })
export const previewTarget = link.extend({ server: z.string(), session: z.string(), callId: z.string() })
export type PreviewTarget = z.infer<typeof previewTarget>
export const previewContents = z.array(z.object({ text: z.string(), mimeType: z.string().optional() })).min(1)

const resultSchema = z.object({ content: z.array(z.unknown()) })
const linkBlock = link.extend({ type: z.literal('resource_link') })

export function resourceLinks(value: unknown) {
  const result = resultSchema.safeParse(value)
  if (!result.success) return []
  return result.data.content.flatMap(block => {
    const parsed = linkBlock.safeParse(block)
    return parsed.success ? [parsed.data] : []
  })
}

export function previewText(text: string, mimeType?: string) {
  const type = mimeType?.split(';')[0]?.trim().toLowerCase()
  if (type === 'text/markdown') return { markdown: true, text }
  if (type === 'application/json' || type?.endsWith('+json')) {
    try {
      const pretty = JSON.stringify(JSON.parse(text), null, 2)
      // Preserve exact numeric literals and duplicate keys if JSON serialization changes them.
      if (pretty.replace(/\s/g, '') === text.replace(/\s/g, '')) return { markdown: false, text: pretty }
    } catch { /* Malformed JSON remains readable as plain text. */ }
  }
  return { markdown: false, text }
}
