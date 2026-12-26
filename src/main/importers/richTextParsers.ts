import { lexer, type Token } from 'marked'
import { parse as parseHtml } from 'node-html-parser'
import type { PMDoc, PMMark, PMNode } from '../../shared/types'
import {
  createEmptyDoc,
  getOutlineBody,
  makeCodeOutline,
  makeImageOutline,
  makeQuoteOutline,
  makeTableOutline,
  makeTextOutline,
  plainTextFromInline,
  tableFromStrings
} from '../../shared/outline'
import { markdownInlineToPM } from './fileImporter'

export interface ImageResolution {
  assetId?: string
  src?: string
}

export type ImageResolver = (src: string, alt: string) => ImageResolution | null

export interface OutlineParseOptions {
  warnings?: string[]
  imageResolver?: ImageResolver
}

export interface OutlineParseResult {
  content: PMDoc
  firstHeading: string | null
}

const STANDALONE_IMAGE_RE = /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)$/

function parseMarkdownTableBlock(raw: string): PMNode | null {
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  if (lines.length < 2) return null
  if (!lines.every((line) => line.startsWith('|') && line.endsWith('|'))) return null
  const sepRe = /^\|(?:\s*:?-{2,}:?\s*\|)+$/
  if (!lines.some((line) => sepRe.test(line))) return null
  const splitRow = (line: string): string[] =>
    line
      .slice(1, -1)
      .split(/(?<!\\)\|/)
      .map((cell) => cell.trim().replace(/\\\|/g, '|'))
  const rows = lines.filter((line) => !sepRe.test(line)).map(splitRow)
  if (!rows.length) return null
  return makeTableOutline(tableFromStrings(rows, true))
}

function standaloneImageMatch(text: string): { alt: string; src: string } | null {
  const m = STANDALONE_IMAGE_RE.exec(text.trim())
  return m ? { alt: m[1], src: m[2] } : null
}

function imageNode(
  src: string,
  alt: string,
  opts: OutlineParseOptions,
  outlineOpts: { checked?: boolean | null } = {}
): PMNode | null {
  const warnings = opts.warnings ?? []
  if (opts.imageResolver) {
    const res = opts.imageResolver(src, alt)
    if (!res) return null
    return makeImageOutline({ assetId: res.assetId ?? null, src: res.src ?? null, alt, caption: alt }, outlineOpts)
  }
  if (!/^(https?:|data:|asset:)/i.test(src) && !src) {
    warnings.push('图片地址为空，已忽略')
    return null
  }
  return makeImageOutline({ src, alt, caption: alt }, outlineOpts)
}

function paragraphTokenToNodes(t: any, opts: OutlineParseOptions): PMNode[] {
  const raw = String(t.text ?? '')
  const img = standaloneImageMatch(raw)
  if (img) {
    const node = imageNode(img.src, img.alt, opts)
    return node ? [node] : []
  }
  if (!raw.trim()) return []
  return [makeTextOutline(markdownInlineToPM(raw))]
}

function listItemToNodes(item: any, opts: OutlineParseOptions): PMNode[] {
  const checked = item.task ? Boolean(item.checked) : null
  const tokens = ((item.tokens ?? []) as any[]).filter((s) => s.type !== 'checkbox')
  let first: PMNode | null = null
  const extra: PMNode[] = []
  const addTextPart = (raw: string): void => {
    const img = standaloneImageMatch(raw)
    if (img) {
      const node = imageNode(img.src, img.alt, opts, { checked })
      if (node) {
        if (!first) first = node
        else extra.push(node)
      }
      return
    }
    if (!raw.trim()) return
    const inline = markdownInlineToPM(raw)
    if (!first) first = makeTextOutline(inline, { checked })
    else extra.push(makeTextOutline(inline))
  }
  for (const sub of tokens) {
    if (sub.type === 'text' || sub.type === 'paragraph') {
      const raw = String(sub.text ?? '')
      const tableNode = parseMarkdownTableBlock(raw)
      if (tableNode) {
        if (!first) first = tableNode
        else extra.push(tableNode)
        continue
      }
      addTextPart(raw)
      continue
    }
    if (sub.type === 'table') {
      const subNodes = tokensToOutline([sub], opts)
      if (!first) first = subNodes[0] ?? null
      else extra.push(...subNodes)
      continue
    }
    if (sub.type === 'list' || sub.type === 'blockquote') {
      extra.push(...tokensToOutline([sub], opts))
      continue
    }
    if (sub.type === 'code') {
      extra.push(makeCodeOutline(String(sub.text ?? ''), String(sub.lang ?? '')))
      continue
    }
    if (typeof sub.text === 'string' && sub.text.trim()) addTextPart(sub.text)
  }
  if (!first) {
    return extra.length ? extra : [makeTextOutline([], { checked })]
  }
  if (extra.length) {
    const body = (first as PMNode).content?.[0] ?? { type: 'outlineBody' }
    const existing = ((first as PMNode).content ?? []).slice(1)
    first = { ...(first as PMNode), content: [body, ...existing, ...extra] }
  }
  return [first]
}

function tokensToOutline(tokens: Token[] | undefined, opts: OutlineParseOptions): PMNode[] {
  const nodes: PMNode[] = []
  const warnings = opts.warnings ?? []
  if (!tokens) return nodes
  for (const token of tokens) {
    const t = token as any
    switch (token.type) {
      case 'space':
      case 'def':
      case 'checkbox':
        break
      case 'heading': {
        const raw = String(t.text ?? '').trim()
        if (raw) nodes.push(makeTextOutline(markdownInlineToPM(raw)))
        break
      }
      case 'paragraph':
      case 'text': {
        if (token.type === 'text' && Array.isArray(t.tokens) && t.tokens.length) {
          const raw = String(t.text ?? '')
          const img = standaloneImageMatch(raw)
          if (img) {
            const node = imageNode(img.src, img.alt, opts)
            if (node) nodes.push(node)
          } else if (raw.trim()) {
            nodes.push(makeTextOutline(markdownInlineToPM(raw)))
          }
        } else {
          nodes.push(...paragraphTokenToNodes(t, opts))
        }
        break
      }
      case 'list': {
        for (const item of (t.items ?? []) as any[]) {
          nodes.push(...listItemToNodes(item, opts))
        }
        break
      }
      case 'blockquote': {
        const parts = ((t.tokens ?? []) as any[]).filter((p) => p.text != null)
        const inline: PMNode[] = []
        parts.forEach((p, idx) => {
          if (idx > 0) inline.push({ type: 'hardBreak' })
          inline.push(...markdownInlineToPM(String(p.text ?? '')))
        })
        if (inline.length) nodes.push(makeQuoteOutline(inline))
        else if (t.text) nodes.push(makeQuoteOutline(String(t.text)))
        break
      }
      case 'code': {
        nodes.push(makeCodeOutline(String(t.text ?? ''), String(t.lang ?? '')))
        break
      }
      case 'table': {
        const header = Array.isArray(t.header) ? t.header.map((c: any) => String(c.text ?? '')) : []
        const rows = Array.isArray(t.rows) ? t.rows.map((r: any[]) => r.map((c) => String(c.text ?? ''))) : []
        const all = header.length ? [header, ...rows] : rows
        if (all.length) nodes.push(makeTableOutline(tableFromStrings(all, true)))
        break
      }
      case 'hr':
        warnings.push('已跳过分隔线')
        break
      case 'html': {
        const raw = String(t.text ?? '')
        const plain = decodeEntities(raw.replace(/<[^>]+>/g, ' ')).trim()
        if (plain) nodes.push(makeTextOutline(plain))
        break
      }
      default: {
        if (Array.isArray(t.tokens) && t.tokens.length) {
          nodes.push(...tokensToOutline(t.tokens, opts))
        } else if (typeof t.text === 'string' && t.text.trim()) {
          nodes.push(makeTextOutline(t.text.trim()))
        }
      }
    }
  }
  return nodes
}

export function parseMarkdownLoose(source: string, opts: OutlineParseOptions = {}): OutlineParseResult {
  const warnings = opts.warnings ?? []
  let tokens: Token[]
  try {
    tokens = lexer(source.replace(/\r\n?/g, '\n'), { gfm: true, breaks: false }) as Token[]
  } catch {
    return { content: parsePlainTextToOutline(source).content, firstHeading: null }
  }
  let firstHeading: string | null = null
  for (const token of tokens) {
    if (token.type === 'space') continue
    if (token.type === 'heading') {
      const text = String((token as any).text ?? '').trim()
      firstHeading = text ? plainTextFromInline(markdownInlineToPM(text)).trim() || null : null
    }
    break
  }
  const nodes = tokensToOutline(tokens, { ...opts, warnings })
  return {
    content: { type: 'doc', content: nodes.length ? nodes : createEmptyDoc().content },
    firstHeading
  }
}

export function parsePlainTextToOutline(text: string): { content: PMDoc; firstLine: string | null } {
  const lines = text
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  const nodes: PMNode[] = lines.map((line) => makeTextOutline(line))
  return {
    content: { type: 'doc', content: nodes.length ? nodes : createEmptyDoc().content },
    firstLine: lines[0] ?? null
  }
}

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&#39;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => {
      try {
        return String.fromCodePoint(parseInt(hex, 16))
      } catch {
        return ''
      }
    })
    .replace(/&#(\d+);/g, (_, dec: string) => {
      try {
        return String.fromCodePoint(Number(dec))
      } catch {
        return ''
      }
    })
    .replace(/&amp;/gi, '&')
}

function withMark(marks: PMMark[], type: string, attrs?: Record<string, unknown>): PMMark[] {
  if (marks.some((m) => m.type === type)) return marks
  return [...marks, attrs ? { type, attrs } : { type }]
}

function tagOf(node: any): string {
  return String(node?.tagName || '').toLowerCase()
}

function htmlInlineNodes(node: any, marks: PMMark[] = []): PMNode[] {
  if (!node) return []
  if (node.nodeType === 3) {
    const text = decodeEntities(String(node.rawText ?? node.text ?? '')).replace(/\u00a0/g, ' ')
    if (!text) return []
    const child: PMNode = { type: 'text', text }
    if (marks.length) child.marks = marks.map((m) => ({ type: m.type, ...(m.attrs ? { attrs: { ...m.attrs } } : {}) }))
    return [child]
  }
  const tag = tagOf(node)
  if (['script', 'style', 'head', 'noscript', 'template', 'title', 'meta', 'link'].includes(tag)) return []
  if (tag === 'br') return [{ type: 'hardBreak' }]
  if (tag === 'img') return []
  let nextMarks = marks
  if (tag === 'strong' || tag === 'b') nextMarks = withMark(marks, 'bold')
  else if (tag === 'em' || tag === 'i') nextMarks = withMark(marks, 'italic')
  else if (tag === 'u' || tag === 'ins') nextMarks = withMark(marks, 'underline')
  else if (tag === 's' || tag === 'del' || tag === 'strike') nextMarks = withMark(marks, 'strike')
  else if (tag === 'code') nextMarks = withMark(marks, 'code')
  else if (tag === 'a') {
    const href = String(node.getAttribute?.('href') || '')
    if (/^(https?:|mailto:)/i.test(href)) {
      nextMarks = withMark(marks, 'link', { href, target: '_blank', rel: 'noopener noreferrer nofollow' })
    }
  }
  const out: PMNode[] = []
  for (const child of node.childNodes ?? []) out.push(...htmlInlineNodes(child, nextMarks))
  return out
}

function trimInlineNodes(nodes: PMNode[]): PMNode[] {
  let start = 0
  let end = nodes.length
  while (start < end && nodes[start].type === 'text' && !(nodes[start].text ?? '').trim()) start += 1
  while (end > start && nodes[end - 1].type === 'text' && !(nodes[end - 1].text ?? '').trim()) end -= 1
  const result: PMNode[] = []
  for (let i = start; i < end; i += 1) {
    const node = nodes[i]
    if (node.type !== 'text') {
      result.push(node)
      continue
    }
    let text = (node.text ?? '').replace(/\s+/g, ' ')
    if (i === start) text = text.replace(/^\s+/, '')
    if (i === end - 1) text = text.replace(/\s+$/, '')
    if (text) result.push({ ...node, text })
  }
  return result
}

const HTML_BLOCK_TAGS = new Set([
  'p',
  'div',
  'section',
  'article',
  'main',
  'header',
  'footer',
  'aside',
  'ul',
  'ol',
  'li',
  'blockquote',
  'pre',
  'table',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'figure',
  'figcaption',
  'hr',
  'dl',
  'dt',
  'dd',
  'center'
])

function hasBlockChild(node: any): boolean {
  return (node.childNodes ?? []).some((c: any) => c.nodeType === 1 && HTML_BLOCK_TAGS.has(tagOf(c)))
}

function htmlImageNode(img: any, opts: OutlineParseOptions): PMNode | null {
  const src = String(img.getAttribute?.('src') || '').trim()
  const alt = String(img.getAttribute?.('alt') || img.getAttribute?.('title') || '').trim()
  if (!src) return null
  return imageNode(src, alt, opts)
}

function htmlBlocks(nodes: any[], opts: OutlineParseOptions): PMNode[] {
  const out: PMNode[] = []
  const warnings = opts.warnings ?? []
  for (const node of nodes) {
    if (!node) continue
    if (node.nodeType === 3) {
      const text = decodeEntities(String(node.rawText ?? node.text ?? '')).trim()
      if (text) out.push(makeTextOutline(text))
      continue
    }
    const tag = tagOf(node)
    if (['script', 'style', 'head', 'noscript', 'template', 'meta', 'link', 'title'].includes(tag)) continue
    if (tag === 'br') continue
    switch (tag) {
      case 'h1':
      case 'h2':
      case 'h3':
      case 'h4':
      case 'h5':
      case 'h6': {
        const inline = htmlInlineNodes(node)
        if (plainTextFromInline(inline).trim()) out.push(makeTextOutline(inline))
        break
      }
      case 'p': {
        const children = (node.childNodes ?? []) as any[]
        const imgEls = children.filter((c) => c.nodeType === 1 && tagOf(c) === 'img')
        const otherEls = children.filter((c) => !(c.nodeType === 1 && tagOf(c) === 'img'))
        const inline: PMNode[] = []
        for (const c of otherEls) inline.push(...htmlInlineNodes(c))
        if (plainTextFromInline(inline).trim()) out.push(makeTextOutline(inline))
        for (const img of imgEls) {
          const n = htmlImageNode(img, opts)
          if (n) out.push(n)
        }
        break
      }
      case 'img': {
        const n = htmlImageNode(node, opts)
        if (n) out.push(n)
        break
      }
      case 'ul':
      case 'ol': {
        const lis = ((node.childNodes ?? []) as any[]).filter((c) => c.nodeType === 1 && tagOf(c) === 'li')
        for (const li of lis) {
          const liChildren = (li.childNodes ?? []) as any[]
          const nested = liChildren.filter((c) => c.nodeType === 1 && (tagOf(c) === 'ul' || tagOf(c) === 'ol'))
          const inlineNodes: PMNode[] = []
          for (const c of liChildren) {
            if (c.nodeType === 1 && (tagOf(c) === 'ul' || tagOf(c) === 'ol')) continue
            inlineNodes.push(...htmlInlineNodes(c))
          }
          const cleaned = trimInlineNodes(inlineNodes)
          const children = nested.flatMap((nl) => htmlBlocks([nl], opts))
          if (plainTextFromInline(cleaned).trim()) out.push(makeTextOutline(cleaned, {}, children))
          else out.push(...children)
        }
        break
      }
      case 'blockquote': {
        let inline: PMNode[]
        if (hasBlockChild(node)) {
          const blocks = htmlBlocks(node.childNodes ?? [], opts)
          inline = []
          blocks.forEach((b, idx) => {
            if (idx > 0) inline.push({ type: 'hardBreak' })
            const body = getOutlineBody(b)
            if (body?.content) inline.push(...body.content)
          })
        } else {
          inline = htmlInlineNodes(node)
        }
        if (plainTextFromInline(inline).trim()) out.push(makeQuoteOutline(inline))
        break
      }
      case 'pre': {
        const codeEl = ((node.childNodes ?? []) as any[]).find((c) => c.nodeType === 1 && tagOf(c) === 'code')
        const target = codeEl ?? node
        const cls = String(target.getAttribute?.('class') || '')
        const langMatch = /language-([\w-]+)/.exec(cls)
        out.push(makeCodeOutline(String(target.text ?? node.text ?? '').replace(/^\n+|\n+$/g, ''), langMatch ? langMatch[1] : ''))
        break
      }
      case 'table': {
        const rows: string[][] = []
        const trs = node.querySelectorAll ? node.querySelectorAll('tr') : []
        for (const tr of trs) {
          const cells = (((tr as any).childNodes ?? []) as any[]).filter(
            (c) => c.nodeType === 1 && (tagOf(c) === 'td' || tagOf(c) === 'th')
          )
          if (cells.length) rows.push(cells.map((c: any) => String(c.text ?? '').replace(/\s+/g, ' ').trim()))
        }
        if (rows.length) out.push(makeTableOutline(tableFromStrings(rows, true)))
        break
      }
      case 'hr':
        warnings.push('已跳过分隔线')
        break
      default: {
        if (hasBlockChild(node)) {
          out.push(...htmlBlocks(node.childNodes ?? [], opts))
        } else {
          const inline = htmlInlineNodes(node)
          if (plainTextFromInline(inline).trim()) out.push(makeTextOutline(inline))
        }
      }
    }
  }
  return out
}

export function parseHtmlToOutline(html: string, opts: OutlineParseOptions = {}): { content: PMDoc; title: string | null } {
  let root: any
  try {
    root = parseHtml(html, { lowerCaseTagName: true, comment: false })
  } catch {
    return { content: parsePlainTextToOutline(html.replace(/<[^>]+>/g, ' ')).content, title: null }
  }
  const titleEl = root.querySelector('title')
  const h1El = root.querySelector('h1')
  const title = String(titleEl?.text || h1El?.text || '').replace(/\s+/g, ' ').trim() || null
  const body = root.querySelector('body') ?? root
  const nodes = htmlBlocks((body.childNodes ?? []) as any[], opts)
  return {
    content: { type: 'doc', content: nodes.length ? nodes : createEmptyDoc().content },
    title
  }
}

export function decodeTextBuffer(buf: Buffer): string {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(buf.subarray(2))
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(buf.subarray(2))
  }
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(buf.subarray(3))
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf)
  } catch {
    // fall through to legacy Chinese encoding
  }
  try {
    return new TextDecoder('gbk').decode(buf)
  } catch {
    return buf.toString('utf8')
  }
}

const RTF_SKIP_DESTINATIONS = new Set([
  'fonttbl',
  'colortbl',
  'stylesheet',
  'info',
  'pict',
  'object',
  'header',
  'footer',
  'headerl',
  'headerr',
  'footerl',
  'footerr',
  'fldinst',
  'filetbl',
  'listtable',
  'listoverridetable',
  'revtbl',
  'rsidtbl',
  'themedata',
  'colorschememapping',
  'datastore',
  'latentstyles',
  'xmlnstbl',
  'mmathPr',
  'generator',
  'pgdsctbl',
  'fchars',
  'lchars',
  'listtext',
  'pntext'
])

function decodeHexBytes(bytes: number[], codepage: number): string {
  if (!bytes.length) return ''
  const buf = Buffer.from(bytes)
  const encoding =
    codepage === 936 ? 'gbk' : codepage === 950 ? 'big5' : codepage === 932 ? 'shift_jis' : codepage === 65001 ? 'utf-8' : 'windows-1252'
  try {
    return new TextDecoder(encoding).decode(buf)
  } catch {
    return buf.toString('latin1')
  }
}

export function extractRtfText(rtf: string): string {
  let out = ''
  let i = 0
  let skip = false
  let ucSkip = 1
  let fallback = 0
  let codepage = 1252
  const stack: { skip: boolean; ucSkip: number }[] = []
  let hex: number[] = []
  const flushHex = (): void => {
    if (hex.length) {
      out += decodeHexBytes(hex, codepage)
      hex = []
    }
  }
  const len = rtf.length
  while (i < len) {
    const ch = rtf[i]
    if (ch === '{') {
      flushHex()
      stack.push({ skip, ucSkip })
      skip = false
      i += 1
      continue
    }
    if (ch === '}') {
      flushHex()
      const prev = stack.pop()
      skip = prev ? prev.skip : false
      ucSkip = prev ? prev.ucSkip : 1
      i += 1
      continue
    }
    if (ch === '\\') {
      const next = rtf[i + 1]
      if (next === undefined) break
      if (next === '\\' || next === '{' || next === '}') {
        flushHex()
        if (fallback > 0) fallback -= 1
        else if (!skip) out += next
        i += 2
        continue
      }
      if (next === "'") {
        const hx = rtf.slice(i + 2, i + 4)
        if (/^[0-9a-fA-F]{2}$/.test(hx)) {
          if (fallback > 0) fallback -= 1
          else if (!skip) hex.push(parseInt(hx, 16))
          i += 4
          continue
        }
        i += 2
        continue
      }
      if (next === '*') {
        flushHex()
        skip = true
        i += 2
        continue
      }
      if (/[a-zA-Z]/.test(next)) {
        let j = i + 1
        while (j < len && /[a-zA-Z]/.test(rtf[j])) j += 1
        const word = rtf.slice(i + 1, j)
        const numStart = j
        if (rtf[j] === '-') j += 1
        while (j < len && /[0-9]/.test(rtf[j])) j += 1
        const numRaw = rtf.slice(numStart, j)
        const num = numRaw ? Number(numRaw) : null
        if (rtf[j] === ' ') j += 1
        i = j
        if (RTF_SKIP_DESTINATIONS.has(word)) {
          flushHex()
          skip = true
          continue
        }
        if (word === 'ansicpg' && num != null) {
          codepage = num
          continue
        }
        if (word === 'uc' && num != null) {
          ucSkip = Math.max(0, num)
          continue
        }
        if (word === 'u' && num != null) {
          flushHex()
          const code = num < 0 ? num + 65536 : num
          if (!skip) out += String.fromCharCode(code)
          fallback = ucSkip
          continue
        }
        if (skip) continue
        if (word === 'par' || word === 'line') {
          flushHex()
          out += '\n'
          continue
        }
        if (word === 'tab') {
          flushHex()
          out += '\t'
          continue
        }
        continue
      }
      i += 2
      continue
    }
    if (ch === '\r' || ch === '\n') {
      i += 1
      continue
    }
    if (skip) {
      i += 1
      continue
    }
    if (ch === ' ' || ch === '\t') {
      flushHex()
      if (fallback > 0) {
        fallback -= 1
        i += 1
        continue
      }
      out += ch
      i += 1
      continue
    }
    flushHex()
    if (fallback > 0) {
      fallback -= 1
      i += 1
      continue
    }
    out += ch
    i += 1
  }
  flushHex()
  return out
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function validDateKey(y: number, m: number, d: number): string | null {
  if (y < 1900 || y > 2099 || m < 1 || m > 12 || d < 1 || d > 31) return null
  const dt = new Date(y, m - 1, d)
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null
  return `${y}-${pad2(m)}-${pad2(d)}`
}

const DATE_DASH_RE = /(?<!\d)((?:19|20)\d{2})\s*[-._/年]\s*(\d{1,2})\s*[-._/月]\s*(\d{1,2})\s*日?(?!\d)/
const DATE_COMPACT_RE = /(?<!\d)((?:19|20)\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(?!\d)/

export function findDateInText(text: string): { date: string; index: number; length: number } | null {
  for (const re of [DATE_DASH_RE, DATE_COMPACT_RE]) {
    const m = re.exec(text)
    if (!m) continue
    const key = validDateKey(Number(m[1]), Number(m[2]), Number(m[3]))
    if (key) return { date: key, index: m.index, length: m[0].length }
  }
  return null
}

export function cleanTitleText(raw: string): string {
  let s = String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim()
  for (let k = 0; k < 3; k += 1) {
    const before = s
    s = s.replace(/^[\s\-_.·:：|]+/, '').replace(/[\s\-_.·:：|]+$/, '')
    const wrapped = /^[（(\[【]([^（）()\[\]【】]+)[）)\]】]$/.exec(s)
    if (wrapped) s = wrapped[1].trim()
    if (s === before) break
  }
  return s.trim()
}

export function parseNameDate(raw: string): { date: string | null; title: string } {
  const text = cleanTitleText(raw)
  const hit = findDateInText(text)
  if (!hit) return { date: null, title: text }
  let rest = `${text.slice(0, hit.index)} ${text.slice(hit.index + hit.length)}`
  rest = rest.replace(/(^|[\s\-_.])[0-2]\d[0-5]\d[0-5]\d(?=$|[\s\-_.])/g, ' ')
  rest = rest.replace(/(^|[\s\-_.])\d{1,2}[:：]\d{2}([:：]\d{2})?(?=$|[\s\-_.])/g, ' ')
  let title = cleanTitleText(rest)
  if (/^\d{6}$/.test(title)) title = ''
  return { date: hit.date, title }
}

export function stripLeadingOutlineTitle(content: PMDoc, candidates: string[]): PMDoc {
  const wanted = new Set(candidates.map((c) => cleanTitleText(c)).filter(Boolean))
  const nodes = content.content ?? []
  if (!nodes.length || !wanted.size) return content
  const first = nodes[0]
  if (first.type !== 'outlineNode' || first.attrs?.kind !== 'text') return content
  const body = getOutlineBody(first)
  const text = cleanTitleText(plainTextFromInline(body?.content).trim())
  if (!text || !wanted.has(text)) return content
  const rest = nodes.slice(1)
  return { ...content, content: rest.length ? rest : createEmptyDoc().content }
}
