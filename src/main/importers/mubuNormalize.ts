import { parse, type HTMLElement as HtmlElement, type Node as HtmlNode } from 'node-html-parser'
import type { PMDoc, PMMark, PMNode } from '../../shared/types'
import {
  createEmptyDoc,
  makeCodeOutline,
  makeImageOutline,
  makeQuoteOutline,
  makeTableBody,
  makeTextOutline,
  plainTextFromInline,
  tableFromStrings,
  uid,
  walkOutlineTree,
  type ImageBodyAttrs,
  type TableCellInput
} from '../../shared/outline'

export interface NormalizeContext {
  warnings: string[]
}

export interface NormalizedMubuDocument {
  title: string
  content: PMDoc
  warnings: string[]
}

const BLOCK_TAGS = new Set(['P', 'DIV', 'SECTION', 'ARTICLE', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6'])

export function looksLikeHtml(value: string): boolean {
  return /<\/?[a-z][\s\S]*>/i.test(value)
}

export function resolveMubuResourceUrl(src: string): string | null {
  const trimmed = src.trim()
  if (!trimmed) return null
  if (/^data:image\/(png|jpe?g|gif|webp);base64,/i.test(trimmed)) return trimmed
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  if (trimmed.startsWith('//')) return `https:${trimmed}`
  try {
    const base = trimmed.startsWith('/') ? 'https://api2.mubu.com/' : 'https://api2.mubu.com/v3/'
    const url = new URL(trimmed, base)
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.toString()
    return null
  } catch {
    return null
  }
}

function safeLink(href: string | undefined | null): string | null {
  if (!href) return null
  const trimmed = href.trim()
  if (/^(https?:|mailto:)/i.test(trimmed)) return trimmed
  return null
}

function addMark(marks: PMMark[], type: string, attrs?: Record<string, unknown>): PMMark[] {
  if (type === 'textStyle') {
    const existing = marks.find((m) => m.type === 'textStyle')
    if (existing) {
      existing.attrs = { ...(existing.attrs ?? {}), ...(attrs ?? {}) }
      return marks
    }
  }
  if (type === 'link') {
    return [...marks.filter((m) => m.type !== 'link'), { type, attrs }]
  }
  if (!marks.some((m) => m.type === type)) return [...marks, { type, attrs }]
  return marks
}

function marksFromStyle(style: Record<string, string>, marks: PMMark[]): PMMark[] {
  let next = marks
  const weight = style['font-weight']
  if (weight && (weight === 'bold' || weight === 'bolder' || Number(weight) >= 600)) next = addMark(next, 'bold')
  if (style['font-style'] === 'italic' || style['font-style'] === 'oblique') next = addMark(next, 'italic')
  const decoration = style['text-decoration'] || style['text-decoration-line'] || ''
  if (/underline/.test(decoration)) next = addMark(next, 'underline')
  if (/line-through/.test(decoration)) next = addMark(next, 'strike')
  const color = style['color']
  if (color && /^(#[0-9a-f]{3,8}|rgba?\([^)]+\)|[a-z]+)$/i.test(color.trim())) {
    next = addMark(next, 'textStyle', { color: color.trim() })
  }
  const bg = style['background-color'] || style['background']
  if (bg && /^(#[0-9a-f]{3,8}|rgba?\([^)]+\)|[a-z]+)$/i.test(bg.trim()) && bg.trim() !== 'transparent') {
    next = addMark(next, 'highlight', { color: bg.trim() })
  }
  return next
}

function parseStyleAttr(value: string | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  if (!value) return out
  for (const part of value.split(';')) {
    const idx = part.indexOf(':')
    if (idx === -1) continue
    const key = part.slice(0, idx).trim().toLowerCase()
    const val = part.slice(idx + 1).trim()
    if (key && val) out[key] = val
  }
  return out
}

function pushText(out: PMNode[], text: string, marks: PMMark[]): void {
  const clean = text.replace(/\u00a0/g, ' ')
  if (!clean) return
  const parts = clean.split(/\r?\n/)
  parts.forEach((part, index) => {
    if (index > 0) out.push({ type: 'hardBreak' })
    if (part) {
      const node: PMNode = { type: 'text', text: part }
      if (marks.length) node.marks = marks.map((m) => ({ type: m.type, ...(m.attrs ? { attrs: { ...m.attrs } } : {}) }))
      out.push(node)
    }
  })
}

function convertElementChildren(
  el: Pick<HtmlElement, 'childNodes'>,
  marks: PMMark[],
  ctx: NormalizeContext,
  images: string[]
): PMNode[] {
  const out: PMNode[] = []
  for (const child of el.childNodes ?? []) {
    out.push(...convertHtmlNode(child, marks, ctx, images))
  }
  return out
}

function convertHtmlNode(node: HtmlNode, marks: PMMark[], ctx: NormalizeContext, images: string[]): PMNode[] {
  if (node.nodeType === 3) {
    const out: PMNode[] = []
    pushText(out, node.text, marks)
    return out
  }
  if (node.nodeType !== 1) return []
  const el = node as HtmlElement
  const tag = (el.tagName || '').toUpperCase()
  if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'IFRAME') return []
  if (tag === 'BR') return [{ type: 'hardBreak' }]
  if (tag === 'IMG') {
    const src = el.getAttribute('src') || el.getAttribute('data-src')
    const resolved = src ? resolveMubuResourceUrl(src) : null
    if (resolved) images.push(resolved)
    else ctx.warnings.push('图片地址无效，已跳过')
    return []
  }
  let nextMarks = marks
  const classes = new Set((el.getAttribute('class') || '').split(/\s+/).filter(Boolean))
  if (tag === 'B' || tag === 'STRONG' || classes.has('bold')) nextMarks = addMark(nextMarks, 'bold')
  if (tag === 'I' || tag === 'EM' || classes.has('italic')) nextMarks = addMark(nextMarks, 'italic')
  if (tag === 'U' || classes.has('underline')) nextMarks = addMark(nextMarks, 'underline')
  if (tag === 'S' || tag === 'DEL' || tag === 'STRIKE' || classes.has('strikethrough') || classes.has('strike')) {
    nextMarks = addMark(nextMarks, 'strike')
  }
  if (tag === 'CODE' || classes.has('codespan') || classes.has('code')) nextMarks = addMark(nextMarks, 'code')
  if (tag === 'MARK') nextMarks = addMark(nextMarks, 'highlight', { color: '#fff3a3' })
  if (tag === 'A') {
    const href = safeLink(el.getAttribute('href'))
    if (href) nextMarks = addMark(nextMarks, 'link', { href, target: '_blank', rel: 'noopener noreferrer nofollow' })
  }
  const style = parseStyleAttr(el.getAttribute('style'))
  nextMarks = marksFromStyle(style, nextMarks)
  if (classes.has('code')) nextMarks = addMark(nextMarks, 'code')

  const children = convertElementChildren(el, nextMarks, ctx, images)
  if (BLOCK_TAGS.has(tag)) {
    const trimmed = children.slice()
    while (trimmed.length && trimmed[trimmed.length - 1].type === 'hardBreak') trimmed.pop()
    if (trimmed.length) trimmed.push({ type: 'hardBreak' })
    return trimmed
  }
  return children
}

function stripTrailingBreaks(nodes: PMNode[]): PMNode[] {
  const out = nodes.slice()
  while (out.length && out[out.length - 1].type === 'hardBreak') out.pop()
  while (out.length && out[0].type === 'hardBreak') out.shift()
  return out
}

function inlineFromHtml(html: string, ctx: NormalizeContext, images: string[]): PMNode[] {
  const root = parse(html)
  return stripTrailingBreaks(convertElementChildren(root, [], ctx, images))
}

function marksFromSegment(segment: Record<string, any>): PMMark[] {
  let marks: PMMark[] = []
  const style = segment.style && typeof segment.style === 'object' ? segment.style : segment
  if (style.bold) marks = addMark(marks, 'bold')
  if (style.italic) marks = addMark(marks, 'italic')
  if (style.underline) marks = addMark(marks, 'underline')
  if (style.strikethrough || style.strike || style.lineThrough) marks = addMark(marks, 'strike')
  if (style.code || style.codeSpan) marks = addMark(marks, 'code')
  const color = style.color || style.textColor
  if (typeof color === 'string' && color.trim()) marks = addMark(marks, 'textStyle', { color: color.trim() })
  const highlight = style.background || style.backgroundColor || style.highlight
  if (typeof highlight === 'string' && highlight.trim() && highlight !== 'transparent') {
    marks = addMark(marks, 'highlight', { color: highlight.trim() })
  }
  const href = segment.href || segment.url || style.href || style.link
  if (typeof href === 'string' && safeLink(href)) {
    marks = addMark(marks, 'link', { href: safeLink(href), target: '_blank', rel: 'noopener noreferrer nofollow' })
  }
  return marks
}

function inlineFromSegments(segments: any[], ctx: NormalizeContext, images: string[]): PMNode[] {
  const out: PMNode[] = []
  for (const segment of segments) {
    if (typeof segment === 'string') {
      pushText(out, segment, [])
      continue
    }
    if (!segment || typeof segment !== 'object') continue
    const type = segment.type
    const possibleImage = segment.src || segment.image || segment.imageUrl || segment.url
    if ((type === 2 || type === 'image' || type === 'img') && typeof possibleImage === 'string') {
      const resolved = resolveMubuResourceUrl(possibleImage)
      if (resolved) images.push(resolved)
      continue
    }
    if (typeof segment.text === 'string' && (type === undefined || type === 1 || type === 'text')) {
      const marks = marksFromSegment(segment)
      // 分段里的 text 是纯文本；如果它本身是 HTML 片段，则按 HTML 解析
      if (looksLikeHtml(segment.text)) {
        const htmlImages: string[] = []
        const htmlNodes = inlineFromHtml(segment.text, ctx, htmlImages)
        out.push(...htmlNodes)
        images.push(...htmlImages)
      } else {
        pushText(out, segment.text, marks)
      }
      continue
    }
    if (Array.isArray(segment.children)) {
      out.push(...inlineFromSegments(segment.children, ctx, images))
      continue
    }
    if (Array.isArray(segment.content)) {
      out.push(...inlineFromSegments(segment.content, ctx, images))
      continue
    }
    if (typeof segment.value === 'string') pushText(out, segment.value, marksFromSegment(segment))
  }
  return stripTrailingBreaks(out)
}

export function richToInline(value: unknown, ctx: NormalizeContext, images: string[] = []): PMNode[] {
  if (value == null) return []
  if (typeof value === 'string') {
    if (!value) return []
    if (looksLikeHtml(value)) {
      const htmlImages: string[] = []
      const nodes = inlineFromHtml(value, ctx, htmlImages)
      images.push(...htmlImages)
      return nodes
    }
    const out: PMNode[] = []
    pushText(out, value, [])
    return out
  }
  if (Array.isArray(value)) return inlineFromSegments(value, ctx, images)
  if (typeof value === 'object') {
    const obj = value as Record<string, any>
    if (typeof obj.text === 'string' || Array.isArray(obj.content) || Array.isArray(obj.children)) {
      return inlineFromSegments([obj], ctx, images)
    }
  }
  return []
}

function plainTextOf(value: unknown): string {
  const ctx: NormalizeContext = { warnings: [] }
  const images: string[] = []
  const inline = richToInline(value, ctx, images)
  return plainTextFromInline(inline).trim()
}

function decodeHtmlText(html: string): string {
  if (!looksLikeHtml(html)) return html
  try {
    return parse(html).text
  } catch {
    return html
  }
}

function htmlTableToPM(tableEl: HtmlElement, ctx: NormalizeContext): PMNode {
  const rows: TableCellInput[][] = []
  const trs = tableEl.querySelectorAll('tr')
  for (const tr of trs) {
    const cells: TableCellInput[] = []
    for (const cell of tr.childNodes) {
      if (cell.nodeType !== 1) continue
      const cel = cell as HtmlElement
      const tag = cel.tagName.toUpperCase()
      if (tag !== 'TD' && tag !== 'TH') continue
      const cellImages: string[] = []
      const inline = stripTrailingBreaks(convertElementChildren(cel, [], ctx, cellImages))
      cells.push({ content: inline, header: tag === 'TH' })
    }
    if (cells.length) rows.push(cells)
  }
  if (rows.length && !rows[0].some((c) => c.header)) {
    rows[0] = rows[0].map((c) => ({ ...c, header: true }))
  }
  return makeTableBody(rows.length ? rows : [[{ content: [] }]])
}

function rowsFromRawTable(raw: unknown, ctx: NormalizeContext): PMNode | null {
  let value = raw
  if (typeof value === 'string') {
    if (looksLikeHtml(value)) {
      try {
        const table = parse(value).querySelector('table')
        if (table) return htmlTableToPM(table, ctx)
      } catch {
        // fall through
      }
    }
    return null
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const obj = value as Record<string, any>
    value = obj.rows ?? obj.cells ?? obj.data ?? null
  }
  if (!Array.isArray(value)) return null
  const rows: TableCellInput[][] = value.map((row) =>
    (Array.isArray(row) ? row : row && typeof row === 'object' && Array.isArray((row as any).cells) ? (row as any).cells : []).map(
      (cell: unknown) => {
        if (cell && typeof cell === 'object') {
          const c = cell as Record<string, any>
          const images: string[] = []
          const inline = richToInline(c.text ?? c.content ?? c.value ?? '', ctx, images)
          return { content: stripTrailingBreaks(inline), header: Boolean(c.header || c.isHeader) }
        }
        const images: string[] = []
        return { content: richToInline(cell == null ? '' : String(cell), ctx, images) }
      }
    )
  )
  const nonEmpty = rows.filter((r) => r.length > 0)
  if (!nonEmpty.length) return null
  if (nonEmpty[0].length && !nonEmpty[0].some((c) => c.header)) {
    nonEmpty[0] = nonEmpty[0].map((c) => ({ ...c, header: true }))
  }
  return makeTableBody(nonEmpty)
}

function extractLanguageFromEl(el: HtmlElement): string {
  const direct = el.getAttribute('data-language') || el.getAttribute('lang')
  if (direct) return direct
  const classes = (el.getAttribute('class') || '').split(/\s+/)
  for (const cls of classes) {
    const m = cls.match(/^(?:language|lang)-(.+)$/)
    if (m) return m[1]
  }
  const codeEl = el.querySelector('code')
  if (codeEl) {
    for (const cls of (codeEl.getAttribute('class') || '').split(/\s+/)) {
      const m = cls.match(/^(?:language|lang)-(.+)$/)
      if (m) return m[1]
    }
  }
  return ''
}

function extractPreBlock(preEl: HtmlElement): { code: string; language: string } {
  // node-html-parser 按 HTML 规范把 <pre> 内部当作纯文本，需要从原始片段里取语言与 <code> 内容
  const raw = preEl.rawText || preEl.text || ''
  const langFromRaw = raw.match(/(?:language|lang)-([^\s"'<>]+)/i)?.[1] ?? ''
  const language = extractLanguageFromEl(preEl) || langFromRaw
  const withoutCodeTags = raw
    .replace(/^\s*<code\b[^>]*>/i, '')
    .replace(/<\/code>\s*$/i, '')
  return { code: decodeHtmlText(withoutCodeTags).replace(/\r\n?/g, '\n'), language }
}

function htmlCodeBlock(html: string): { code: string; language: string } | null {
  try {
    const root = parse(html)
    const pre = root.querySelector('pre')
    if (!pre) return null
    return extractPreBlock(pre)
  } catch {
    return null
  }
}

function checkedFromNode(node: Record<string, any>): boolean | null {
  if (typeof node.checked === 'boolean') return node.checked
  if (typeof node.taskStatus === 'number') return node.taskStatus === 2
  if (typeof node.taskStatus === 'string' && /done|finish|complete/i.test(node.taskStatus)) return true
  if (typeof node.taskDone === 'boolean') return node.taskDone
  if (typeof node.done === 'boolean') return node.done
  return null
}

function extractImageAttrs(node: Record<string, any>): ImageBodyAttrs | null {
  const type = String(node.type ?? node.kind ?? '').toLowerCase()
  let raw: any = node.image ?? node.imageInfo ?? node.imageUrl ?? node.img
  if (!raw && ['image', 'img', 'picture'].includes(type)) raw = node.url ?? node.src ?? node.image
  if (!raw && typeof node.image === 'string') raw = node.image
  if (!raw) return null
  let src = ''
  let alt = ''
  let width: number | null = null
  let height: number | null = null
  if (typeof raw === 'string') src = raw
  else if (typeof raw === 'object') {
    src = raw.url || raw.src || raw.path || ''
    alt = raw.alt || raw.name || ''
    width = typeof raw.width === 'number' ? raw.width : null
    height = typeof raw.height === 'number' ? raw.height : null
  }
  const resolved = src ? resolveMubuResourceUrl(src) : null
  if (!resolved) return null
  const caption = String(node.caption ?? node.alt ?? alt ?? '').trim()
  return { src: resolved, alt: alt || caption, caption, width, height }
}

function normalizeChildren(rawChildren: unknown, ctx: NormalizeContext): PMNode[] {
  let children = rawChildren
  if (typeof children === 'string' && children.trim().startsWith('[')) {
    try {
      children = JSON.parse(children)
    } catch {
      return []
    }
  }
  if (!Array.isArray(children)) return []
  return children.map((child) => normalizeMubuNode(child, ctx)).filter((n): n is PMNode => Boolean(n))
}

function normalizeMubuNode(raw: unknown, ctx: NormalizeContext): PMNode | null {
  if (!raw || typeof raw !== 'object') return null
  const node = raw as Record<string, any>
  const mubuId = node.id != null ? String(node.id) : node.uid != null ? String(node.uid) : null
  const options = {
    mubuId,
    checked: checkedFromNode(node),
    note: plainTextOf(node.note ?? node.remark ?? node.notes ?? '').replace(/\n{3,}/g, '\n\n')
  }
  const children = normalizeChildren(node.children, ctx)
  const type = String(node.type ?? node.kind ?? '').toLowerCase()

  // 显式图片节点
  const explicitImage = extractImageAttrs(node)
  const rawText = node.text ?? node.title ?? ''
  if (explicitImage && (!rawText || typeof rawText !== 'string' || !rawText.trim())) {
    return makeImageOutline(explicitImage, options, children)
  }

  // 显式代码节点
  if (node.code != null || ['code', 'codeblock', 'code_block'].includes(type)) {
    const codeRaw = node.code
    let code = ''
    let language = String(node.language ?? node.lang ?? '')
    if (typeof codeRaw === 'string') code = decodeHtmlText(codeRaw)
    else if (codeRaw && typeof codeRaw === 'object') {
      code = String((codeRaw as any).text ?? (codeRaw as any).code ?? '')
      language = language || String((codeRaw as any).language ?? (codeRaw as any).lang ?? '')
    }
    if (!code) code = decodeHtmlText(String(rawText || ''))
    if (!language) {
      const cls = String(node.className ?? node.class ?? '')
      const m = cls.match(/(?:language|lang)-([^\s]+)/)
      if (m) language = m[1]
    }
    return makeCodeOutline(code, language, options, children)
  }

  // 显式表格节点
  if (node.table != null || node.tableData != null || ['table', 'tableblock', 'table_block'].includes(type)) {
    const table = rowsFromRawTable(node.table ?? node.tableData ?? node.rows, ctx)
    if (table) {
      return {
        type: 'outlineNode',
        attrs: { id: uid(), note: options.note, folded: false, checked: options.checked, kind: 'table', mubuId },
        content: [table, ...children]
      }
    }
  }

  // 文本 / HTML 块
  const images: string[] = []
  const inlineCtx: NormalizeContext = { warnings: ctx.warnings }
  let bodyKind: 'text' | 'quote' | 'code' | 'table' | 'image' = type === 'quote' || type === 'blockquote' ? 'quote' : 'text'
  let inline: PMNode[] = []

  if (typeof rawText === 'string' && looksLikeHtml(rawText)) {
    let root: HtmlElement
    try {
      root = parse(rawText)
    } catch {
      root = parse('')
    }
    const significant = (root.childNodes ?? []).filter((c) => {
      if (c.nodeType === 3) return c.text.trim().length > 0
      if (c.nodeType !== 1) return false
      const tag = (c as HtmlElement).tagName.toUpperCase()
      return !['SCRIPT', 'STYLE'].includes(tag)
    })
    const firstEl = significant.length === 1 && significant[0].nodeType === 1 ? (significant[0] as HtmlElement) : null
    const firstTag = firstEl?.tagName.toUpperCase()
    if (firstEl && firstTag === 'PRE') {
      const preBlock = extractPreBlock(firstEl)
      return makeCodeOutline(preBlock.code, preBlock.language, options, children)
    }
    if (firstEl && firstTag === 'TABLE') {
      return {
        type: 'outlineNode',
        attrs: { id: uid(), note: options.note, folded: false, checked: options.checked, kind: 'table', mubuId },
        content: [htmlTableToPM(firstEl, ctx), ...children]
      }
    }
    if (firstEl && firstTag === 'BLOCKQUOTE') {
      bodyKind = 'quote'
      inline = stripTrailingBreaks(convertElementChildren(firstEl, [], inlineCtx, images))
    } else {
      inline = inlineFromHtml(rawText, inlineCtx, images)
    }
  } else if (rawText) {
    inline = richToInline(rawText, inlineCtx, images)
  }

  // 把 HTML 中的 <pre>/<table> 混排内容也尽量识别出来
  if (!inline.length && typeof rawText === 'string' && looksLikeHtml(rawText)) {
    const codeBlock = htmlCodeBlock(rawText)
    if (codeBlock) return makeCodeOutline(codeBlock.code, codeBlock.language, options, children)
  }

  const textContent = plainTextFromInline(inline).trim()
  const hasNote = Boolean(options.note)

  // 没有文字、只有图片：第一张做图片节点，其余作为图片子节点
  if (!textContent && images.length) {
    const imageNodes = images.map((src) => makeImageOutline({ src, alt: '', caption: '' }, { mubuId: null }))
    const [firstImage, ...rest] = imageNodes
    if (!firstImage) return null
    // 把原节点属性合并进第一张图片
    firstImage.attrs = { ...firstImage.attrs, id: uid(), note: options.note, checked: options.checked, mubuId }
    firstImage.content = [...(firstImage.content ?? []), ...rest, ...children]
    return firstImage
  }

  if (!textContent && !hasNote && !children.length) return null

  const extraImages = images.map((src) => makeImageOutline({ src, alt: '', caption: '' }))
  const content: PMNode[] = [
    bodyKind === 'quote' ? { type: 'quoteBody', content: inline } : { type: 'outlineBody', content: inline },
    ...extraImages,
    ...children
  ]
  return {
    type: 'outlineNode',
    attrs: { id: uid(), note: options.note, folded: false, checked: options.checked, kind: bodyKind, mubuId },
    content
  }
}

export function normalizeMubuDocument(payload: { name?: string; definition?: unknown }, fallbackTitle = ''): NormalizedMubuDocument {
  const ctx: NormalizeContext = { warnings: [] }
  let definition: any = payload.definition
  if (typeof definition === 'string') {
    try {
      definition = JSON.parse(definition)
    } catch {
      definition = null
    }
  }
  const rawNodes: any[] = Array.isArray(definition?.nodes) ? definition.nodes : []
  const docName = (payload.name || fallbackTitle || '').trim()
  let title = docName
  let contentRaw = rawNodes

  const first = rawNodes[0]
  if (first && typeof first === 'object') {
    const firstText = plainTextOf(first.text ?? first.title ?? '')
    const firstChildren = Array.isArray(first.children) ? first.children : []
    const firstId = String(first.id ?? '').toLowerCase()
    const normalizedName = docName.replace(/\s+/g, '')
    const looksRoot =
      firstChildren.length > 0 &&
      ((docName && firstText.replace(/\s+/g, '') === normalizedName) ||
        firstId === 'root' ||
        (!docName && rawNodes.length === 1) ||
        (rawNodes.length === 1 && /^(root|doc|document)$/i.test(String(first.type ?? ''))))
    if (looksRoot) {
      if (!title) title = firstText
      contentRaw = [...firstChildren, ...rawNodes.slice(1)]
    } else if (!title && firstText) {
      title = firstText
    }
  }

  const nodes: PMNode[] = []
  for (const rawNode of contentRaw) {
    const normalized = normalizeMubuNode(rawNode, ctx)
    if (normalized) nodes.push(normalized)
  }
  if (!title) {
    title = '未命名文档'
  }
  const content: PMDoc = nodes.length ? { type: 'doc', content: nodes } : createEmptyDoc()
  return { title, content, warnings: ctx.warnings }
}

export type ImageResolver = (url: string) => Promise<{ assetId: string } | null>

/**
 * 下载并本地化文档中的图片。失败时保留远程地址并写告警，不丢节点。
 */
export async function localizeDocumentImages(doc: PMDoc, resolver: ImageResolver): Promise<string[]> {
  const warnings: string[] = []
  const cache = new Map<string, { assetId: string } | null>()
  const targets: { node: PMNode; body: PMNode }[] = []
  walkOutlineTree(doc.content, (node) => {
    const body = node.content?.[0]
    if (body?.type === 'imageBlock') targets.push({ node, body })
    // 也检查图片子节点（walk 本身会遍历到，但顶层循环已覆盖）
  })
  for (const { body } of targets) {
    const src = typeof body.attrs?.src === 'string' ? body.attrs.src : ''
    if (!src) {
      if (!body.attrs?.assetId) warnings.push('存在没有地址的图片占位')
      continue
    }
    // data URL 转本地资源
    let result = cache.get(src)
    if (result === undefined) {
      try {
        result = await resolver(src)
      } catch {
        result = null
      }
      cache.set(src, result)
    }
    if (result?.assetId) {
      body.attrs = { ...(body.attrs ?? {}), assetId: result.assetId }
    } else {
      warnings.push(`图片下载失败，已保留远程地址：${src.slice(0, 120)}`)
    }
  }
  return warnings
}

export { tableFromStrings }
