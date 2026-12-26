import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { randomUUID } from 'node:crypto'
import { XMLParser } from 'fast-xml-parser'
import { lexer, type Token, type Tokens } from 'marked'
import type { FileImportReport, PMDoc, PMMark, PMNode } from '../../shared/types'
import { createEmptyDoc, makeCodeOutline, makeImageOutline, makeTextOutline } from '../../shared/outline'
import { createFolder, getDatabase, insertDocument } from '../db'
import { getImportJob } from './mubuImporter'

export function uniqueRootFolderName(base = '文件导入'): string {
  const clean = (base || '文件导入').trim() || '文件导入'
  const existing = new Set(
    (getDatabase().prepare('SELECT name FROM folders WHERE parent_id IS NULL AND deleted_at IS NULL').all() as any[]).map(
      (r) => String(r.name)
    )
  )
  if (!existing.has(clean)) return clean
  for (let i = 2; i < 1000; i += 1) {
    const candidate = `${clean} (${i})`
    if (!existing.has(candidate)) return candidate
  }
  return `${clean} ${Date.now()}`
}

function textNode(text: string, marks: PMMark[] = []): PMNode {
  const node: PMNode = { type: 'text', text }
  if (marks.length) node.marks = marks.map((m) => ({ type: m.type, ...(m.attrs ? { attrs: { ...m.attrs } } : {}) }))
  return node
}

function addMark(marks: PMMark[], type: string, attrs?: Record<string, unknown>): PMMark[] {
  return marks.some((m) => m.type === type) ? marks : [...marks, { type, ...(attrs ? { attrs } : {}) }]
}

function pushText(out: PMNode[], text: string, marks: PMMark[]): void {
  const parts = text.replace(/\u00a0/g, ' ').split(/\r?\n/)
  parts.forEach((part, index) => {
    if (index > 0) out.push({ type: 'hardBreak' })
    if (part) out.push(textNode(part, marks))
  })
}

function wrapMarks(nodes: PMNode[], mark: PMMark): PMNode[] {
  return nodes.map((node) => {
    if (node.type !== 'text') return node
    const has = (node.marks ?? []).some((m) => m.type === mark.type)
    if (has) return node
    return { ...node, marks: [...(node.marks ?? []), mark] }
  })
}

function markedInlineToNodes(tokens: Token[] | undefined, marks: PMMark[] = []): PMNode[] {
  const out: PMNode[] = []
  if (!tokens) return out
  for (const token of tokens) {
    const t = token as Tokens.Generic & { tokens?: Token[]; text?: string; href?: string; title?: string | null; raw?: string }
    switch (token.type) {
      case 'text':
      case 'escape':
      case 'plain':
        if (t.tokens?.length) out.push(...markedInlineToNodes(t.tokens, marks))
        else pushText(out, t.text ?? t.raw ?? '', marks)
        break
      case 'strong':
        out.push(...markedInlineToNodes(t.tokens, addMark(marks, 'bold')))
        break
      case 'em':
        out.push(...markedInlineToNodes(t.tokens, addMark(marks, 'italic')))
        break
      case 'del':
        out.push(...markedInlineToNodes(t.tokens, addMark(marks, 'strike')))
        break
      case 'codespan':
        pushText(out, (t.text ?? '').replace(/\n/g, ' '), addMark(marks, 'code'))
        break
      case 'br':
        out.push({ type: 'hardBreak' })
        break
      case 'link': {
        const href = typeof t.href === 'string' && /^(https?:|mailto:)/i.test(t.href) ? t.href : null
        const next = href
          ? addMark(marks, 'link', { href, target: '_blank', rel: 'noopener noreferrer nofollow' })
          : marks
        out.push(...markedInlineToNodes(t.tokens, next))
        break
      }
      case 'image':
        // 行内图片降级为 alt 文本；独立图片行另行处理
        pushText(out, t.text || '', marks)
        break
      default:
        if (t.tokens?.length) out.push(...markedInlineToNodes(t.tokens, marks))
        else if (typeof t.text === 'string') pushText(out, t.text, marks)
        else if (typeof t.raw === 'string') pushText(out, t.raw, marks)
    }
  }
  return out
}

export function markdownInlineToPM(text: string): PMNode[] {
  try {
    const tokens = lexer(text, { gfm: true, breaks: false }) as Token[]
    const first = tokens[0] as Tokens.Paragraph | undefined
    if (first && Array.isArray(first.tokens)) return markedInlineToNodes(first.tokens)
    // 多段落时逐段合并
    const out: PMNode[] = []
    for (const token of tokens) {
      const para = token as Tokens.Paragraph
      if (para.tokens) {
        if (out.length) out.push({ type: 'hardBreak' })
        out.push(...markedInlineToNodes(para.tokens))
      }
    }
    return out
  } catch {
    return text ? [textNode(text)] : []
  }
}

const STANDALONE_IMAGE_RE = /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)\s*$/

export function parseMarkdownDocument(source: string, fallbackTitle = '未命名文档'): {
  title: string
  content: PMDoc
  warnings: string[]
} {
  const warnings: string[] = []
  const lines = source.replace(/\r\n?/g, '\n').split('\n')
  let title = fallbackTitle.trim() || '未命名文档'
  let startIndex = 0
  // 第一个非空行是 H1 时作为文档标题
  let firstNonEmpty = -1
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].trim()) {
      firstNonEmpty = i
      break
    }
  }
  if (firstNonEmpty >= 0) {
    const h1 = lines[firstNonEmpty].match(/^#\s+(.+?)\s*#*\s*$/)
    if (h1) {
      title = h1[1].trim()
      startIndex = firstNonEmpty + 1
    }
  }

  const roots: PMNode[] = []
  const stack: { indent: number; node: PMNode }[] = []
  let lastNode: PMNode | null = null

  const attachAt = (node: PMNode, indent: number): void => {
    while (stack.length && indent <= stack[stack.length - 1].indent) stack.pop()
    if (stack.length) {
      const parent = stack[stack.length - 1].node
      parent.content = parent.content ?? []
      parent.content.push(node)
    } else {
      roots.push(node)
    }
    stack.push({ indent, node })
    lastNode = node
  }

  const appendNote = (text: string): void => {
    if (!lastNode) {
      warnings.push('开头的引用块没有归属节点，已作为普通节点导入')
      attachAt(makeTextOutline(text), 0)
      return
    }
    const current = String(lastNode.attrs?.note || '')
    lastNode.attrs = { ...(lastNode.attrs ?? {}), note: current ? `${current}\n${text}` : text }
  }

  let i = startIndex
  while (i < lines.length) {
    const line = lines[i]
    const trimmed = line.trim()
    if (!trimmed) {
      i += 1
      continue
    }
    const expanded = line.replace(/\t/g, '  ')
    const leading = expanded.match(/^ */)?.[0].length ?? 0

    const fence = trimmed.match(/^```(.*)$/)
    if (fence) {
      const lang = fence[1].trim().split(/\s+/)[0] || ''
      const codeLines: string[] = []
      i += 1
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i].replace(/^ {0,4}/, ''))
        i += 1
      }
      if (i < lines.length) i += 1
      const indent = stack.length ? Math.max(0, Math.floor(leading / 2) - 1) : 0
      attachAt(makeCodeOutline(codeLines.join('\n'), lang), indent)
      continue
    }

    if (trimmed.startsWith('>')) {
      appendNote(trimmed.replace(/^>\s?/, ''))
      i += 1
      continue
    }

    const heading = trimmed.match(/^(#{2,6})\s+(.+?)\s*#*\s*$/)
    if (heading) {
      const node = makeTextOutline(markdownInlineToPM(heading[2].trim()))
      // 标题作为新的顶层/上层节点：清空同级缩进栈
      stack.length = 0
      attachAt(node, -1)
      i += 1
      continue
    }

    const list = expanded.match(/^( *)(?:[-*+]|\d+[.)])\s+(.*)$/)
    if (list) {
      let body = list[2]
      let checked: boolean | null = null
      const task = body.match(/^\[([ xX])\]\s+(.*)$/)
      if (task) {
        checked = task[1].toLowerCase() === 'x'
        body = task[2]
      }
      const indent = Math.floor(list[1].length / 2)
      const img = body.match(STANDALONE_IMAGE_RE)
      if (img) {
        const alt = img[1]
        const src = img[2]
        attachAt(makeImageOutline({ src, alt, caption: alt }, { checked }), indent)
      } else {
        attachAt(makeTextOutline(markdownInlineToPM(body), { checked }), indent)
      }
      i += 1
      continue
    }

    const standaloneImage = trimmed.match(STANDALONE_IMAGE_RE)
    if (standaloneImage) {
      attachAt(
        makeImageOutline({ src: standaloneImage[2], alt: standaloneImage[1], caption: standaloneImage[1] }),
        stack.length ? Math.max(0, Math.floor(leading / 2) - 1) : 0
      )
      i += 1
      continue
    }

    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      warnings.push('已跳过分隔线')
      i += 1
      continue
    }
    if (trimmed.startsWith('|') && trimmed.endsWith('|')) {
      // 简单表格降级为逐行文本节点
      const cells = trimmed
        .slice(1, -1)
        .split('|')
        .map((c) => c.trim())
        .filter((c) => !/^:?-{2,}:?$/.test(c))
      if (cells.length) {
        attachAt(makeTextOutline(cells.join(' | ')), stack.length ? Math.max(0, Math.floor(leading / 2)) : 0)
      }
      i += 1
      continue
    }

    // 普通段落
    attachAt(makeTextOutline(markdownInlineToPM(trimmed)), stack.length ? Math.max(0, Math.floor(leading / 2) - 1) : 0)
    i += 1
  }

  const content: PMDoc = roots.length ? { type: 'doc', content: roots } : createEmptyDoc()
  return { title, content, warnings }
}

function asArray<T>(value: T | T[] | undefined | null): T[] {
  if (value == null) return []
  return Array.isArray(value) ? value : [value]
}

export function parseOpmlDocument(source: string, fallbackTitle = '未命名文档'): {
  title: string
  content: PMDoc
  warnings: string[]
} {
  const warnings: string[] = []
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    textNodeName: '#text',
    parseAttributeValue: false,
    parseTagValue: false,
    trimValues: false
  })
  let parsed: any
  try {
    parsed = parser.parse(source)
  } catch {
    throw new Error('OPML 文件格式无法解析')
  }
  const headTitle = String(parsed?.opml?.head?.title ?? '').trim()
  let title = fallbackTitle.trim() || headTitle || '未命名文档'
  const body = parsed?.opml?.body
  const rootOutlines = asArray<any>(body?.outline)
  const getText = (o: any): string => String(o?.['@_text'] ?? o?.['@_title'] ?? o?.['#text'] ?? '').trim()
  const getNote = (o: any): string => String(o?.['@__note'] ?? o?.['@_note'] ?? '').trim()

  const buildNode = (raw: any): PMNode => {
    const text = getText(raw)
    const note = getNote(raw)
    const childRaws = asArray<any>(raw?.outline)
    const children = childRaws.map(buildNode)
    if (text && !children.length) return makeTextOutline(text, { note, mubuId: raw?.['@_id'] ? String(raw['@_id']) : null })
    if (text) return makeTextOutline(text, { note, mubuId: raw?.['@_id'] ? String(raw['@_id']) : null }, children)
    return makeTextOutline('（分组）', { note }, children)
  }

  let topRaws = rootOutlines
  if (rootOutlines.length === 1) {
    const only = rootOutlines[0]
    const onlyText = getText(only)
    const children = asArray<any>(only?.outline)
    // 幕布导出的 OPML 通常用单个根 outline 包住整篇文档
    if (children.length) {
      title = onlyText || title
      topRaws = children
    }
  }
  if (!topRaws.length) warnings.push('OPML 中没有大纲节点')
  const roots = topRaws.map(buildNode)
  const content: PMDoc = roots.length ? { type: 'doc', content: roots } : createEmptyDoc()
  return { title, content, warnings }
}

export function importExportFiles(filePaths: string[]): FileImportReport | null {
  const valid = filePaths.filter((p) => /\.(opml|md|markdown)$/i.test(p))
  if (!valid.length) throw new Error('请选择 .opml 或 .md 文件')
  const d = getDatabase()
  const targetRoot = createFolder(null, uniqueRootFolderName('幕布导入'))
  const jobId = `job_${randomUUID().replace(/-/g, '').slice(0, 16)}`
  const now = Date.now()
  d.prepare(
    `INSERT INTO import_jobs(id, provider, status, target_folder_id, target_folder_name, total, processed, succeeded, skipped, failed, options_json, created_at, updated_at, finished_at)
     VALUES (?, 'files', 'completed', ?, ?, ?, 0, 0, 0, 0, ?, ?, ?, ?)`
  ).run(jobId, targetRoot.id, targetRoot.name, valid.length, JSON.stringify({}), now, now, now)

  const insertItem = d.prepare(
    `INSERT INTO import_items(id, job_id, kind, source_id, source_name, target_folder_id, status, warnings_json, sort_order)
     VALUES (?, ?, 'doc', ?, ?, ?, ?, ?, ?)`
  )
  let firstDocId: string | null = null
  let succeeded = 0
  let failed = 0
  valid.forEach((filePath, index) => {
    const itemId = `ii_${randomUUID().replace(/-/g, '').slice(0, 16)}`
    const fileName = basename(filePath)
    const fallbackTitle = fileName.replace(/\.(opml|md|markdown)$/i, '')
    try {
      const source = readFileSync(filePath, 'utf8')
      let parsed: { title: string; content: PMDoc; warnings: string[] }
      if (/\.opml$/i.test(filePath)) parsed = parseOpmlDocument(source, fallbackTitle)
      else parsed = parseMarkdownDocument(source, fallbackTitle)
      const doc = insertDocument({
        folderId: targetRoot.id,
        title: parsed.title || fallbackTitle,
        content: parsed.content,
        source: 'file',
        importedAt: now
      })
      if (!firstDocId) firstDocId = doc.id
      succeeded += 1
      insertItem.run(itemId, jobId, fileName, fileName, targetRoot.id, 'done', JSON.stringify(parsed.warnings.slice(0, 50)), index)
      d.prepare('UPDATE import_items SET local_doc_id = ? WHERE id = ?').run(doc.id, itemId)
    } catch (err) {
      failed += 1
      const message = (err instanceof Error ? err.message : String(err)).slice(0, 300)
      insertItem.run(itemId, jobId, fileName, fileName, targetRoot.id, 'failed', '[]', index)
      d.prepare('UPDATE import_items SET error = ? WHERE id = ?').run(message, itemId)
    }
  })
  d.prepare('UPDATE import_jobs SET total = ?, processed = ?, succeeded = ?, failed = ?, updated_at = ? WHERE id = ?').run(
    valid.length,
    valid.length,
    succeeded,
    failed,
    Date.now(),
    jobId
  )
  const job = getImportJob(jobId)
  if (!job) return null
  return { job, firstDocId }
}
