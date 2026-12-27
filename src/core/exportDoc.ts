import type { DocumentRecord, PMDoc, PMNode } from '../shared/types'
import { getOutlineBody, getOutlineChildren, isOutlineNode, nodeLabel, plainTextFromInline } from '../shared/outline'

function xmlEscape(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function inlineToMarkdown(nodes: PMNode[] | undefined): string {
  if (!nodes) return ''
  let out = ''
  for (const node of nodes) {
    if (node.type === 'hardBreak') {
      out += '<br>'
      continue
    }
    if (node.type !== 'text') {
      out += inlineToMarkdown(node.content)
      continue
    }
    let text = node.text ?? ''
    const marks = node.marks ?? []
    const types = new Set(marks.map((m) => m.type))
    if (types.has('code')) text = `\`${text}\``
    if (types.has('strike')) text = `~~${text}~~`
    if (types.has('italic')) text = `*${text}*`
    if (types.has('bold')) text = `**${text}**`
    if (types.has('underline')) text = `<u>${text}</u>`
    const link = marks.find((m) => m.type === 'link')
    if (link && typeof link.attrs?.href === 'string') {
      text = `[${text}](${link.attrs.href})`
    }
    out += text
  }
  return out
}

export type AssetLinker = (assetId: string) => string | null

function defaultImagePath(node: PMNode): string {
  const id = String(node.attrs?.assetId || '')
  const alt = String(node.attrs?.alt || node.attrs?.caption || '图片')
  return id ? `assets/${id}` : alt
}

interface RenderMarkdownOptions {
  noteCallout?: boolean
}

function renderMarkdownNodes(
  nodes: PMNode[] | undefined,
  depth: number,
  lines: string[],
  assetLinker?: AssetLinker,
  opts: RenderMarkdownOptions = {}
): void {
  const indent = '  '.repeat(depth)
  for (const node of nodes ?? []) {
    if (!isOutlineNode(node)) continue
    const body = getOutlineBody(node)
    const kind = String(node.attrs?.kind || 'text')
    const checked = node.attrs?.checked
    const noteText = String(node.attrs?.note || '').trim()
    const childNodes = getOutlineChildren(node)
    const isEmptyLeaf =
      (kind === 'text' || kind === 'quote') &&
      !plainTextFromInline(body?.content).trim() &&
      !noteText &&
      childNodes.length === 0
    if (isEmptyLeaf) continue
    const checkbox = checked === true ? '[x] ' : checked === false ? '[ ] ' : ''

    if (kind === 'image' && body) {
      const assetId = body.attrs?.assetId ? String(body.attrs.assetId) : ''
      const caption = String(body.attrs?.caption || body.attrs?.alt || '图片')
      const src =
        (assetId && assetLinker ? assetLinker(assetId) : null) ||
        (body.attrs?.src ? String(body.attrs.src) : null) ||
        defaultImagePath({ ...body, attrs: { ...body.attrs, assetId } })
      lines.push(`${indent}- ${checkbox}![${caption}](${src})`)
    } else if (kind === 'code' && body) {
      const lang = String(body.attrs?.language || '')
      const code = plainTextFromInline(body.content)
      lines.push(`${indent}- ${checkbox}\`\`\`${lang}`)
      for (const codeLine of code.split('\n')) {
        lines.push(`${indent}  ${codeLine}`)
      }
      lines.push(`${indent}  \`\`\``)
    } else if (kind === 'table' && body) {
      const rows = (body.content ?? []).map((row) =>
        (row.content ?? []).map((cell) => {
          const inline = cell.content?.flatMap((p) => p.content ?? []) ?? []
          return inlineToMarkdown(inline).replace(/\|/g, '\\|').replace(/\n/g, ' ')
        })
      )
      rows.forEach((cells, rowIndex) => {
        lines.push(`${indent}${rowIndex === 0 ? '- ' : '  '}| ${cells.join(' | ')} |`)
        if (rowIndex === 0) {
          lines.push(`${indent}  | ${cells.map(() => '---').join(' | ')} |`)
        }
      })
    } else {
      const inline = body?.type === 'outlineBody' || body?.type === 'quoteBody' ? body.content : []
      const bodyMd = inlineToMarkdown(inline)
      const quotePrefix = kind === 'quote' ? '> ' : ''
      lines.push(`${indent}- ${checkbox}${quotePrefix}${bodyMd}`.replace(/\s+$/, ' '))
    }

    const note = String(node.attrs?.note || '').trim()
    if (note) {
      if (opts.noteCallout) lines.push(`${indent}  > [!NOTE]`)
      for (const noteLine of note.split(/\r?\n/)) {
        lines.push(`${indent}  > ${noteLine}`)
      }
    }
    const children = getOutlineChildren(node)
    if (children.length) renderMarkdownNodes(children, depth + 1, lines, assetLinker, opts)
  }
}

export function exportDocumentToMarkdown(doc: DocumentRecord, title: string, assetLinker?: AssetLinker): string {
  const lines: string[] = [`# ${title || doc.title}`, '']
  renderMarkdownNodes(doc.content.content, 0, lines, assetLinker)
  return `${lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`
}

export function contentToEditableMarkdown(content: PMDoc): string {
  const lines: string[] = []
  renderMarkdownNodes(
    content.content,
    0,
    lines,
    (assetId) => `asset://local/${encodeURIComponent(assetId)}`,
    { noteCallout: true }
  )
  return `${lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`
}

function opmlNodes(nodes: PMNode[] | undefined, depth: number, lines: string[]): void {
  const pad = '  '.repeat(depth)
  for (const node of nodes ?? []) {
    if (!isOutlineNode(node)) continue
    const kind = String(node.attrs?.kind || 'text')
    const note = String(node.attrs?.note || '').trim()
    const children = getOutlineChildren(node)
    if ((kind === 'text' || kind === 'quote') && !nodeLabel(node).trim() && !note && children.length === 0) continue
    const text = nodeLabel(node).replace(/\s+/g, ' ').trim() || '空节点'
    const noteAttr = note ? ` _note="${xmlEscape(note)}"` : ''
    if (children.length) {
      lines.push(`${pad}<outline text="${xmlEscape(text)}"${noteAttr}>`)
      opmlNodes(children, depth + 1, lines)
      lines.push(`${pad}</outline>`)
    } else {
      lines.push(`${pad}<outline text="${xmlEscape(text)}"${noteAttr}/>`)
    }
  }
}

export function exportDocumentToOpml(doc: DocumentRecord, title: string): string {
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<opml version="2.0">',
    '  <head>',
    `    <title>${xmlEscape(title)}</title>`,
    '  </head>',
    '  <body>',
    `    <outline text="${xmlEscape(title)}">`
  ]
  opmlNodes(doc.content.content, 3, lines)
  lines.push('    </outline>', '  </body>', '</opml>', '')
  return lines.join('\n')
}

export function exportDocumentToJson(doc: DocumentRecord, title: string): string {
  return JSON.stringify(
    {
      format: 'glitterfold-document',
      version: 2,
      exportedAt: new Date().toISOString(),
      title,
      kind: doc.kind,
      diaryDate: doc.diaryDate,
      diaryGroup: doc.diaryGroup,
      tags: doc.tags,
      content: doc.content
    },
    null,
    2
  )
}

export function collectAssetIds(doc: PMDoc): string[] {
  const ids = new Set<string>()
  const walk = (nodes: PMNode[] | undefined): void => {
    for (const node of nodes ?? []) {
      const body = getOutlineBody(node)
      if (body) {
        if (body.type === 'imageBlock' && body.attrs?.assetId) ids.add(String(body.attrs.assetId))
        walk(getOutlineChildren(node))
      } else if (node.content) {
        walk(node.content)
      }
    }
  }
  walk(doc.content)
  return [...ids]
}

export function safeFileBase(title: string): string {
  return (title || '未命名文档').replace(/[\\/:*?"<>|]/g, '_').slice(0, 80) || '未命名文档'
}

export function defaultExportName(doc: DocumentRecord, format: 'md' | 'opml' | 'json'): string {
  return `${safeFileBase(doc.title)}.${format}`
}
