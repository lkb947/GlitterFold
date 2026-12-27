import type { OutlineKind, PMDoc, PMNode } from './types'

let uidCounter = 0

export function uid(prefix = 'n'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`
  }
  uidCounter += 1
  return `${prefix}_${Date.now().toString(36)}${uidCounter.toString(36)}`
}

export interface OutlineOptions {
  id?: string
  checked?: boolean | null
  note?: string
  folded?: boolean
  mubuId?: string | null
}

function outlineAttrs(kind: OutlineKind, options: OutlineOptions = {}): Record<string, unknown> {
  return {
    id: options.id ?? uid(),
    note: options.note ?? '',
    folded: options.folded ?? false,
    checked: options.checked ?? null,
    kind,
    mubuId: options.mubuId ?? null
  }
}

function textNode(text: string): PMNode {
  return { type: 'text', text }
}

export function createOutlineNode(options: OutlineOptions = {}): PMNode {
  return {
    type: 'outlineNode',
    attrs: outlineAttrs('text', options),
    content: [{ type: 'outlineBody' }]
  }
}

export function makeTextOutline(
  input: string | PMNode[],
  options: OutlineOptions = {},
  children: PMNode[] = []
): PMNode {
  const inline: PMNode[] = typeof input === 'string' ? (input ? [textNode(input)] : []) : input
  return {
    type: 'outlineNode',
    attrs: outlineAttrs('text', options),
    content: [{ type: 'outlineBody', content: inline }, ...children]
  }
}

export function makeQuoteOutline(
  input: string | PMNode[],
  options: OutlineOptions = {},
  children: PMNode[] = []
): PMNode {
  const inline: PMNode[] = typeof input === 'string' ? (input ? [textNode(input)] : []) : input
  return {
    type: 'outlineNode',
    attrs: outlineAttrs('quote', options),
    content: [{ type: 'quoteBody', content: inline }, ...children]
  }
}

export function makeCodeOutline(
  code: string,
  language = '',
  options: OutlineOptions = {},
  children: PMNode[] = []
): PMNode {
  return {
    type: 'outlineNode',
    attrs: outlineAttrs('code', options),
    content: [
      {
        type: 'codeBlock',
        attrs: { language: language || null },
        content: code ? [textNode(code)] : []
      },
      ...children
    ]
  }
}

export interface ImageBodyAttrs {
  assetId?: string | null
  src?: string | null
  alt?: string | null
  caption?: string | null
  width?: number | null
  height?: number | null
}

export function makeImageOutline(
  image: ImageBodyAttrs,
  options: OutlineOptions = {},
  children: PMNode[] = []
): PMNode {
  return {
    type: 'outlineNode',
    attrs: outlineAttrs('image', options),
    content: [
      {
        type: 'imageBlock',
        attrs: {
          assetId: image.assetId ?? null,
          src: image.src ?? null,
          alt: image.alt ?? '',
          caption: image.caption ?? '',
          width: image.width ?? null,
          height: image.height ?? null
        }
      },
      ...children
    ]
  }
}

export interface TableCellInput {
  content: PMNode[]
  header?: boolean
}

export function makeTableBody(rows: TableCellInput[][]): PMNode {
  return {
    type: 'table',
    content: rows.map((row) => ({
      type: 'tableRow',
      content: row.map((cell) => ({
        type: cell.header ? 'tableHeader' : 'tableCell',
        content: [{ type: 'paragraph', content: cell.content.length ? cell.content : [] }]
      }))
    }))
  }
}

export function tableFromStrings(rows: string[][], firstRowHeader = true): PMNode {
  const width = rows.reduce((max, row) => Math.max(max, row.length), 0)
  return makeTableBody(
    rows.map((row, rowIndex) => {
      const cells: TableCellInput[] = []
      for (let i = 0; i < width; i += 1) {
        const value = row[i] ?? ''
        cells.push({ content: value ? [textNode(value)] : [], header: firstRowHeader && rowIndex === 0 })
      }
      return cells
    })
  )
}

export function makeTableOutline(
  table: PMNode,
  options: OutlineOptions = {},
  children: PMNode[] = []
): PMNode {
  return {
    type: 'outlineNode',
    attrs: outlineAttrs('table', options),
    content: [table, ...children]
  }
}

export function createEmptyDoc(): PMDoc {
  return { type: 'doc', content: [createOutlineNode()] }
}

export function getOutlineChildren(node: PMNode): PMNode[] {
  if (node.type !== 'outlineNode') return []
  return (node.content ?? []).slice(1)
}

export function getOutlineBody(node: PMNode): PMNode | null {
  if (node.type !== 'outlineNode') return null
  return node.content?.[0] ?? null
}

export function isOutlineNode(value: unknown): value is PMNode {
  return Boolean(value && typeof value === 'object' && (value as PMNode).type === 'outlineNode')
}

export interface CloneOutlineOptions {
  freshIds?: boolean
  unfold?: boolean
}

function cloneNodeDeep(node: PMNode, options: CloneOutlineOptions): PMNode {
  const copy: PMNode = { ...node }
  if (node.attrs) copy.attrs = { ...node.attrs }
  if (node.marks) {
    copy.marks = node.marks.map((mark) => ({
      type: mark.type,
      ...(mark.attrs ? { attrs: { ...mark.attrs } } : {})
    }))
  }
  if (node.type === 'outlineNode') {
    copy.attrs = { ...(copy.attrs ?? {}) }
    if (options.freshIds !== false) copy.attrs.id = uid()
    if (options.unfold !== false) copy.attrs.folded = false
  }
  if (node.content) copy.content = node.content.map((child) => cloneNodeDeep(child, options))
  return copy
}

/** 深拷贝大纲节点（含行内标记、表格、图片等全部属性），默认刷新节点 ID 并展开 */
export function cloneOutlineNodes(nodes: PMNode[] | undefined, options: CloneOutlineOptions = {}): PMNode[] {
  return (nodes ?? []).map((node) => cloneNodeDeep(node, options))
}

export function cloneOutlineNode(node: PMNode, options: CloneOutlineOptions = {}): PMNode {
  return cloneNodeDeep(node, options)
}

export function plainTextFromInline(nodes: PMNode[] | undefined): string {
  if (!nodes) return ''
  let out = ''
  for (const node of nodes) {
    if (node.type === 'text') out += node.text ?? ''
    else if (node.type === 'hardBreak') out += '\n'
    else if (node.type === 'imageBlock') out += (node.attrs?.alt as string) || ''
    else out += plainTextFromInline(node.content)
  }
  return out
}

export function tableToText(table: PMNode): string {
  const rows = (table.content ?? []).map((row) =>
    (row.content ?? [])
      .map((cell) => plainTextFromInline(cell.content?.flatMap((block) => block.content ?? []) ?? []))
      .join('\t')
  )
  return rows.join('\n')
}

export function bodyPlainText(node: PMNode): string {
  const body = getOutlineBody(node)
  if (!body) return ''
  if (body.type === 'outlineBody' || body.type === 'quoteBody') return plainTextFromInline(body.content)
  if (body.type === 'codeBlock') return plainTextFromInline(body.content)
  if (body.type === 'imageBlock') return String(body.attrs?.caption || body.attrs?.alt || '')
  if (body.type === 'table') return tableToText(body)
  return plainTextFromInline(body.content)
}

export function nodeLabel(node: PMNode): string {
  const kind = (node.attrs?.kind as OutlineKind) || 'text'
  const body = getOutlineBody(node)
  if (kind === 'image') {
    const caption = String(body?.attrs?.caption || body?.attrs?.alt || '').trim()
    return caption || '[图片]'
  }
  if (kind === 'table') {
    const firstRow = (body?.content ?? [])[0]
    const text = (firstRow?.content ?? [])
      .map((cell) => plainTextFromInline(cell.content?.flatMap((p) => p.content ?? []) ?? []))
      .filter(Boolean)
      .join(' | ')
    return text || '[表格]'
  }
  const text = bodyPlainText(node).trim()
  if (text) return text
  if (kind === 'code') return '[代码]'
  return '空节点'
}

export function nodeSearchText(node: PMNode): string {
  const parts: string[] = []
  const body = getOutlineBody(node)
  const bodyText = bodyPlainText(node).trim()
  if (bodyText) parts.push(bodyText)
  if (body?.type === 'codeBlock') {
    const lang = body.attrs?.language as string | null
    if (lang) parts.push(lang)
  }
  const note = String(node.attrs?.note || '').trim()
  if (note) parts.push(note)
  return parts.join('\n')
}

export function walkOutlineTree(
  nodes: PMNode[] | undefined,
  visitor: (node: PMNode, parent: PMNode | null, depth: number) => void,
  parent: PMNode | null = null,
  depth = 0
): void {
  for (const node of nodes ?? []) {
    if (!isOutlineNode(node)) continue
    visitor(node, parent, depth)
    walkOutlineTree(getOutlineChildren(node), visitor, node, depth + 1)
  }
}

export interface SearchEntry {
  nodeId: string
  text: string
  label: string
}

export function extractSearchEntries(doc: PMDoc): SearchEntry[] {
  const entries: SearchEntry[] = []
  walkOutlineTree(doc.content, (node) => {
    const id = String(node.attrs?.id || '')
    if (!id) return
    const text = normalizeSearch(nodeSearchText(node))
    if (!text) return
    entries.push({ nodeId: id, text, label: nodeLabel(node).trim() || '空节点' })
  })
  return entries
}

export function normalizeSearch(value: string): string {
  return value.replace(/\s+/g, ' ').trim().toLowerCase()
}

export function countOutlineNodes(doc: PMDoc | null | undefined): number {
  let count = 0
  walkOutlineTree(doc?.content, () => {
    count += 1
  })
  return count
}

export interface LocatedNode {
  node: PMNode
  parent: PMNode | null
  depth: number
  index: number
}

export function findNodeById(doc: PMDoc, nodeId: string): LocatedNode | null {
  let found: LocatedNode | null = null
  const search = (nodes: PMNode[] | undefined, parent: PMNode | null, depth: number): void => {
    const list = nodes ?? []
    for (let i = 0; i < list.length; i += 1) {
      const node = list[i]
      if (!isOutlineNode(node)) continue
      if (node.attrs?.id === nodeId) {
        found = { node, parent, depth, index: i }
        return
      }
      search(getOutlineChildren(node), node, depth + 1)
      if (found) return
    }
  }
  search(doc.content, null, 0)
  return found
}

export interface MindMapNodeData {
  data: { text: string; note?: string; id?: string }
  children?: MindMapNodeData[]
}

export function isMeaningfulOutlineNode(node: PMNode): boolean {
  const kind = (node.attrs?.kind as OutlineKind) || 'text'
  if (kind !== 'text' && kind !== 'quote') return true
  if (bodyPlainText(node).trim()) return true
  if (String(node.attrs?.note || '').trim()) return true
  return getOutlineChildren(node).some(isMeaningfulOutlineNode)
}

export function toMindMapNode(node: PMNode): MindMapNodeData {
  const label = nodeLabel(node)
    .replace(/\s+/g, ' ')
    .trim()
  const note = String(node.attrs?.note || '').trim()
  const data: MindMapNodeData['data'] = {
    text: label.length > 120 ? `${label.slice(0, 117)}...` : label || '空节点',
    id: String(node.attrs?.id || '')
  }
  if (note) data.note = note
  const children = getOutlineChildren(node).filter(isMeaningfulOutlineNode).map(toMindMapNode)
  return children.length ? { data, children } : { data }
}

export function buildMindMapData(doc: PMDoc, title: string): MindMapNodeData {
  const children = (doc.content ?? []).filter(isOutlineNode).filter(isMeaningfulOutlineNode).map(toMindMapNode)
  return {
    data: { text: title.trim() || '未命名文档', id: 'root' },
    children
  }
}

export function countDocWords(doc: PMDoc): number {
  let count = 0
  walkOutlineTree(doc.content, (node) => {
    const text = nodeSearchText(node).replace(/\s+/g, '')
    count += text.length
  })
  return count
}

/**
 * 将带缩进的多行文本解析为大纲树。用于粘贴幕布/其他大纲文本。
 */
export function parseIndentedOutline(text: string): PMNode[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const roots: PMNode[] = []
  const stack: { indent: number; node: PMNode }[] = []

  const stripBullet = (raw: string): { text: string; checked: boolean | null } => {
    let s = raw.replace(/\t/g, '  ')
    s = s.replace(/^\s*(?:[-*+•·]|\d+[.)、])\s+/, '')
    let checked: boolean | null = null
    const task = s.match(/^\[([ xX])\]\s+/)
    if (task) {
      checked = task[1].toLowerCase() === 'x'
      s = s.slice(task[0].length)
    }
    return { text: s.replace(/\s+$/, ''), checked }
  }

  for (const original of lines) {
    if (!original.trim()) continue
    const expanded = original.replace(/\t/g, '  ')
    const indent = expanded.match(/^ */)?.[0].length ?? 0
    const { text, checked } = stripBullet(expanded)
    if (!text.trim()) continue
    const node = makeTextOutline(text, { checked })
    while (stack.length && indent <= stack[stack.length - 1].indent) stack.pop()
    if (stack.length) {
      const parent = stack[stack.length - 1].node
      parent.content = parent.content ?? []
      parent.content.push(node)
    } else {
      roots.push(node)
    }
    stack.push({ indent, node })
  }
  return roots
}
