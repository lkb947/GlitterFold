import type { PMDoc, PMNode } from '../shared/types'
import { createEmptyDoc, getOutlineBody, plainTextFromInline } from '../shared/outline'
import { parseMarkdownLoose } from './importers/richTextParsers'

const ASSET_URL_RE = /^asset:\/\/(?:local\/)?(.+)$/i
const NOTE_MARKER = '[!NOTE]'

function normalizeOutlineNode(node: PMNode): PMNode {
  if (node.type !== 'outlineNode') return node
  const attrs: Record<string, unknown> = { ...(node.attrs ?? {}) }
  let body: PMNode = node.content?.[0] ?? { type: 'outlineBody' }
  let children = (node.content ?? []).slice(1).map(normalizeOutlineNode)

  if (body.type === 'imageBlock' && body.attrs) {
    const src = String(body.attrs.src ?? '')
    const m = ASSET_URL_RE.exec(src)
    if (m) {
      let assetId = m[1]
      try {
        assetId = decodeURIComponent(assetId)
      } catch {
        // keep raw id
      }
      body = { ...body, attrs: { ...body.attrs, assetId, src: null } }
    }
  }

  const noteIndex = children.findIndex((child) => {
    if (child.type !== 'outlineNode' || child.attrs?.kind !== 'quote') return false
    const quoteBody = getOutlineBody(child)
    return quoteBody?.type === 'quoteBody' && plainTextFromInline(quoteBody.content).trimStart().startsWith(NOTE_MARKER)
  })
  if (noteIndex >= 0) {
    const quote = children[noteIndex]
    const quoteBody = getOutlineBody(quote)
    const raw = quoteBody ? plainTextFromInline(quoteBody.content) : ''
    const noteText = raw.replace(/^\s*\[!NOTE\]\s*\n?/, '').trimEnd()
    if (noteText) {
      const existing = String(attrs.note ?? '').trim()
      attrs.note = existing ? `${existing}\n${noteText}` : noteText
    }
    children = children.filter((_, index) => index !== noteIndex)
  }

  return { ...node, attrs, content: [body, ...children] }
}

export function markdownToEditableContent(markdown: string): { content: PMDoc; warnings: string[] } {
  const warnings: string[] = []
  const parsed = parseMarkdownLoose(String(markdown ?? '').replace(/\r\n?/g, '\n'), { warnings })
  const nodes = (parsed.content.content ?? []).map(normalizeOutlineNode)
  return {
    content: { type: 'doc', content: nodes.length ? nodes : createEmptyDoc().content },
    warnings
  }
}
