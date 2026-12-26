import { NodeSelection, TextSelection, type Transaction } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import type { Node as PMNode, ResolvedPos, Schema } from '@tiptap/pm/model'
import type { Editor } from '@tiptap/core'
import {
  makeImageOutline,
  makeTableOutline,
  plainTextFromInline,
  tableFromStrings,
  uid
} from '@shared/outline'

export interface OutlineContext {
  node: PMNode
  pos: number
  depth: number
  body: PMNode
  bodyPos: number
  bodyStart: number
  bodyEnd: number
  bodyType: string
}

export function findOutlineContext($pos: ResolvedPos): OutlineContext | null {
  for (let d = $pos.depth; d >= 1; d -= 1) {
    const node = $pos.node(d)
    if (node.type.name !== 'outlineNode') continue
    const body = node.firstChild
    if (!body) return null
    const pos = $pos.before(d)
    const bodyPos = pos + 1
    return {
      node,
      pos,
      depth: d,
      body,
      bodyPos,
      bodyStart: bodyPos + 1,
      bodyEnd: bodyPos + body.nodeSize,
      bodyType: body.type.name
    }
  }
  return null
}

function freshOutline(schema: Schema, checked: boolean | null = null): PMNode {
  return schema.nodes.outlineNode.create(
    { id: uid(), note: '', folded: false, checked, kind: 'text', mubuId: null },
    [schema.nodes.outlineBody.create()]
  )
}

function bodyKindFromType(bodyType: string): 'text' | 'quote' {
  return bodyType === 'quoteBody' ? 'quote' : 'text'
}

function clampCaret(tr: Transaction, bodyPos: number, bodySize: number): number {
  const bodyStart = bodyPos + 2
  const bodyEnd = bodyStart + bodySize
  const raw = Math.max(tr.selection.from, bodyStart)
  return Math.min(raw, bodyEnd)
}

function describePosition(doc: PMNode, ctx: OutlineContext): { index: number; parent: PMNode; parentPos: number | null } {
  // ctx.pos 是当前节点之前的边界位置，解析后正好位于父节点的内容里
  const $at = doc.resolve(ctx.pos)
  const index = $at.index()
  const parent = $at.parent
  const parentPos = ctx.depth > 1 ? $at.before(ctx.depth - 1) : null
  return { index, parent, parentPos }
}

export function handleOutlineEnter(view: EditorView): boolean {
  const { state } = view
  const initial = findOutlineContext(state.selection.$from)
  if (!initial) return false
  if (initial.bodyType !== 'outlineBody' && initial.bodyType !== 'quoteBody') return false

  const tr = state.tr
  if (!state.selection.empty) {
    tr.deleteSelection()
  }
  const resolved = tr.doc.resolve(Math.min(tr.selection.from, tr.doc.content.size))
  const ctx = findOutlineContext(resolved)
  if (!ctx) return false
  const caret = clampCaret(tr, ctx.bodyPos, ctx.body.content.size)
  if (!(tr.selection instanceof TextSelection) || tr.selection.from !== caret) {
    tr.setSelection(TextSelection.create(tr.doc, caret))
  }
  const offset = caret - ctx.bodyStart

  // 空节点且有子节点：新建首个子节点
  if (ctx.body.content.size === 0 && ctx.node.childCount > 1 && ctx.bodyType === 'outlineBody') {
    const insertAt = ctx.bodyPos + ctx.body.nodeSize
    const child = freshOutline(state.schema, ctx.node.attrs.checked === null ? null : false)
    tr.insert(insertAt, child)
    tr.setSelection(TextSelection.create(tr.doc, insertAt + 2))
    view.dispatch(tr.scrollIntoView())
    return true
  }

  const afterContent = ctx.body.content.cut(offset)
  const beforeContent = ctx.body.content.cut(0, offset)
  const newBeforeBody = ctx.body.type.create(ctx.body.attrs, beforeContent)
  const insertAfter = tr.mapping.map(ctx.pos + ctx.node.nodeSize)
  tr.replaceWith(ctx.bodyPos, ctx.bodyPos + ctx.body.nodeSize, newBeforeBody)
  const afterInsertPos = tr.mapping.map(ctx.pos + ctx.node.nodeSize)

  const newBody = ctx.body.type.create(ctx.body.attrs, afterContent)
  const newAttrs = {
    id: uid(),
    note: '',
    folded: false,
    checked: ctx.node.attrs.checked === null ? null : false,
    kind: bodyKindFromType(ctx.bodyType),
    mubuId: null
  }
  const newOutline = state.schema.nodes.outlineNode.create(newAttrs, [newBody])
  const targetPos = insertAfter >= 0 ? afterInsertPos : insertAfter
  tr.insert(targetPos, newOutline)
  tr.setSelection(TextSelection.create(tr.doc, targetPos + 2))
  view.dispatch(tr.scrollIntoView())
  return true
}

export function handleOutlineTab(view: EditorView, indent: boolean): boolean {
  const { state } = view
  const ctx = findOutlineContext(state.selection.$from)
  if (!ctx) return false
  if (ctx.bodyType === 'table') return false
  if (ctx.bodyType === 'codeBlock') {
    if (!indent) return true
    const tr = state.tr.insertText('  ', state.selection.from, state.selection.to)
    view.dispatch(tr.scrollIntoView())
    return true
  }
  const offset = Math.max(0, Math.min(state.selection.from - ctx.bodyStart, ctx.body.content.size))
  const { index, parent, parentPos } = describePosition(state.doc, ctx)
  const start = ctx.pos
  const end = ctx.pos + ctx.node.nodeSize

  if (indent) {
    if (index <= 0) return true
    const prev = parent.child(index - 1)
    if (prev.type.name !== 'outlineNode') return true
    const tr = state.tr.delete(start, end)
    const insertAt = start - 1
    tr.insert(insertAt, ctx.node)
    tr.setSelection(TextSelection.create(tr.doc, Math.min(insertAt + 2 + offset, tr.doc.content.size)))
    view.dispatch(tr.scrollIntoView())
    return true
  }

  if (ctx.depth <= 1 || parentPos == null) return true
  const parentNode = parent
  const parentEnd = parentPos + parentNode.nodeSize
  const tr = state.tr.delete(start, end)
  const insertAt = tr.mapping.map(parentEnd)
  tr.insert(insertAt, ctx.node)
  tr.setSelection(TextSelection.create(tr.doc, Math.min(insertAt + 2 + offset, tr.doc.content.size)))
  view.dispatch(tr.scrollIntoView())
  return true
}

export function moveOutlineNode(view: EditorView, direction: -1 | 1): boolean {
  const { state } = view
  const ctx = findOutlineContext(state.selection.$from)
  if (!ctx) return false
  const { index, parent } = describePosition(state.doc, ctx)
  const start = ctx.pos
  const end = ctx.pos + ctx.node.nodeSize
  const offset = Math.max(0, Math.min(state.selection.from - ctx.bodyStart, ctx.body.content.size))

  if (direction === -1) {
    if (index <= 0) return true
    const prev = parent.child(index - 1)
    if (prev.type.name !== 'outlineNode') return true
    const insertAt = start - prev.nodeSize
    const tr = state.tr.delete(start, end)
    tr.insert(insertAt, ctx.node)
    tr.setSelection(TextSelection.create(tr.doc, insertAt + 2 + offset))
    view.dispatch(tr.scrollIntoView())
    return true
  }

  const next = index + 1 < parent.childCount ? parent.child(index + 1) : null
  if (!next || next.type.name !== 'outlineNode') return true
  const nextEnd = end + next.nodeSize
  const tr = state.tr.delete(start, end)
  const insertAt = tr.mapping.map(nextEnd)
  tr.insert(insertAt, ctx.node)
  tr.setSelection(TextSelection.create(tr.doc, Math.min(insertAt + 2 + offset, tr.doc.content.size - 1)))
  view.dispatch(tr.scrollIntoView())
  return true
}

export function insertSiblingAfterActive(view: EditorView): boolean {
  const { state } = view
  const ctx = findOutlineContext(state.selection.$from)
  if (!ctx) return false
  const insertAt = ctx.pos + ctx.node.nodeSize
  const node = freshOutline(state.schema, null)
  const tr = state.tr.insert(insertAt, node)
  tr.setSelection(TextSelection.create(tr.doc, insertAt + 2))
  view.dispatch(tr.scrollIntoView())
  return true
}

export function handleOutlineBackspace(view: EditorView): boolean {
  const { state } = view
  const sel = state.selection
  if (!sel.empty) return false
  const ctx = findOutlineContext(sel.$from)
  if (!ctx) return false
  if (ctx.bodyType !== 'outlineBody' && ctx.bodyType !== 'quoteBody') return false
  if (sel.from !== ctx.bodyStart) return false

  const { index, parent } = describePosition(state.doc, ctx)
  const prev = index > 0 ? parent.child(index - 1) : null
  const prevOutline = prev && prev.type.name === 'outlineNode' ? prev : null
  const start = ctx.pos
  const end = ctx.pos + ctx.node.nodeSize
  const isEmpty = ctx.body.content.size === 0
  const childCount = ctx.node.childCount - 1

  if (isEmpty) {
    if (ctx.depth > 1 && (childCount > 0 || !prevOutline)) {
      return handleOutlineTab(view, false)
    }
    if (!prevOutline) {
      if (childCount > 0) {
        const children: PMNode[] = []
        for (let i = 1; i < ctx.node.childCount; i += 1) children.push(ctx.node.child(i))
        const tr = state.tr.replaceWith(start, end, children)
        tr.setSelection(TextSelection.create(tr.doc, Math.min(start + 2, tr.doc.content.size - 1)))
        view.dispatch(tr.scrollIntoView())
      }
      return true
    }
    if (childCount > 0) {
      // 顶层空节点带子节点：把子节点提升到当前层级
      const children: PMNode[] = []
      for (let i = 1; i < ctx.node.childCount; i += 1) children.push(ctx.node.child(i))
      const tr = state.tr.replaceWith(start, end, children)
      tr.setSelection(TextSelection.create(tr.doc, Math.min(start + 2, tr.doc.content.size - 1)))
      view.dispatch(tr.scrollIntoView())
      return true
    }
    const prevStart = ctx.pos - prevOutline.nodeSize
    const prevBodySize = prevOutline.firstChild ? prevOutline.firstChild.content.size : 0
    const target = prevStart + 2 + prevBodySize
    const tr = state.tr.delete(start, end)
    tr.setSelection(TextSelection.create(tr.doc, Math.max(1, target)))
    view.dispatch(tr.scrollIntoView())
    return true
  }

  if (!prevOutline) return true
  const prevBody = prevOutline.firstChild
  if (!prevBody || (prevBody.type.name !== 'outlineBody' && prevBody.type.name !== 'quoteBody')) {
    return true
  }
  const prevStart = ctx.pos - prevOutline.nodeSize
  const prevBodyContentEnd = prevStart + 2 + prevBody.content.size
  const childrenFrag = ctx.node.content.cut(ctx.body.nodeSize)
  const tr = state.tr
  tr.insert(prevBodyContentEnd, ctx.body.content)
  if (childrenFrag.size > 0) {
    const prevContentEnd = tr.mapping.map(ctx.pos - 1)
    tr.insert(prevContentEnd, childrenFrag)
  }
  const delFrom = tr.mapping.map(start)
  const delTo = tr.mapping.map(end)
  tr.delete(delFrom, delTo)
  tr.setSelection(TextSelection.create(tr.doc, Math.min(prevBodyContentEnd, tr.doc.content.size - 1)))
  view.dispatch(tr.scrollIntoView())
  return true
}

export function handleTodoInputRule(view: EditorView, from: number, to: number, text: string): boolean {
  if (text !== ' ') return false
  if (from !== to) return false
  const ctx = findOutlineContext(view.state.doc.resolve(from))
  if (!ctx || ctx.bodyType !== 'outlineBody') return false
  const textBefore = view.state.doc.textBetween(ctx.bodyStart, from, '\n', '\n')
  const lastLine = textBefore.split('\n').pop() ?? ''
  const lineOffset = lastLine.length
  const match = lastLine.match(/^\[([ xX]?)\]$/)
  if (!match) return false
  const lineStart = from - lineOffset
  const checked = match[1].toLowerCase() === 'x'
  const tr = view.state.tr.delete(lineStart, from)
  const trCtx = findOutlineContext(tr.doc.resolve(Math.min(lineStart, tr.doc.content.size - 1)))
  if (!trCtx) return false
  tr.setNodeMarkup(trCtx.pos, undefined, { ...trCtx.node.attrs, checked })
  tr.setSelection(TextSelection.create(tr.doc, lineStart))
  view.dispatch(tr.scrollIntoView())
  return true
}

function findNodePos(doc: PMNode, nodeId: string): { pos: number; node: PMNode } | null {
  let found: { pos: number; node: PMNode } | null = null
  doc.descendants((node, pos) => {
    if (found) return false
    if (node.type.name === 'outlineNode' && node.attrs.id === nodeId) {
      found = { pos, node }
      return false
    }
    return true
  })
  return found
}

export function toggleFoldById(view: EditorView, nodeId: string): boolean {
  const found = findNodePos(view.state.doc, nodeId)
  if (!found) return false
  const tr = view.state.tr.setNodeMarkup(found.pos, undefined, {
    ...found.node.attrs,
    folded: !found.node.attrs.folded
  })
  tr.setMeta('addToHistory', false)
  view.dispatch(tr)
  return true
}

export function setCheckedById(view: EditorView, nodeId: string, checked: boolean): boolean {
  const found = findNodePos(view.state.doc, nodeId)
  if (!found) return false
  const tr = view.state.tr.setNodeMarkup(found.pos, undefined, { ...found.node.attrs, checked })
  view.dispatch(tr)
  return true
}

export type DropPosition = 'before' | 'after' | 'inside'

export function moveNodeById(view: EditorView, dragId: string, targetId: string, position: DropPosition): boolean {
  if (!dragId || !targetId || dragId === targetId) return false
  const drag = findNodePos(view.state.doc, dragId)
  const target = findNodePos(view.state.doc, targetId)
  if (!drag || !target) return false
  const dragEnd = drag.pos + drag.node.nodeSize
  // 目标在拖动节点内部（含自身）时拒绝
  if (target.pos >= drag.pos && target.pos < dragEnd) return false

  let rawInsert: number
  if (position === 'before') rawInsert = target.pos
  else if (position === 'after') rawInsert = target.pos + target.node.nodeSize
  else rawInsert = target.pos + target.node.nodeSize - 1

  const tr = view.state.tr
  if (position === 'inside' && target.node.attrs.folded) {
    tr.setNodeMarkup(target.pos, undefined, { ...target.node.attrs, folded: false })
  }
  tr.delete(drag.pos, dragEnd)
  const insertAt = tr.mapping.map(rawInsert)
  tr.insert(insertAt, drag.node)
  view.dispatch(tr.scrollIntoView())
  return true
}

export function focusNodeById(editor: Editor, nodeId: string): boolean {
  const found = findNodePos(editor.state.doc, nodeId)
  if (!found) return false
  const bodyStart = found.pos + 2
  const tr = editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(bodyStart)))
  tr.scrollIntoView()
  editor.view.dispatch(tr)
  editor.view.focus()
  return true
}

// ------------------------------------------------------------ toolbar helpers

function textblockNode(schema: Schema): PMNode {
  return schema.nodes.outlineNode.create(
    { id: uid(), note: '', folded: false, checked: null, kind: 'text', mubuId: null },
    [schema.nodes.outlineBody.create()]
  )
}

function insertBlockAfterActive(editor: Editor, block: PMNode, trailingText = true): boolean {
  const view = editor.view
  const { state } = view
  const ctx = findOutlineContext(state.selection.$from)
  if (!ctx) return false
  const tr = state.tr
  const nodes: PMNode[] = [block]
  if (trailingText) nodes.push(textblockNode(state.schema))
  const activeIsEmpty = ctx.bodyType === 'outlineBody' && ctx.body.content.size === 0 && ctx.node.childCount === 1
  if (activeIsEmpty) {
    tr.replaceWith(ctx.pos, ctx.pos + ctx.node.nodeSize, nodes)
    const cursorPos = trailingText ? ctx.pos + block.nodeSize + 2 : ctx.pos
    if (trailingText) tr.setSelection(TextSelection.create(tr.doc, cursorPos))
    else tr.setSelection(NodeSelection.create(tr.doc, ctx.pos))
  } else {
    const insertAt = ctx.pos + ctx.node.nodeSize
    tr.insert(insertAt, nodes)
    if (trailingText) tr.setSelection(TextSelection.create(tr.doc, insertAt + block.nodeSize + 2))
    else tr.setSelection(NodeSelection.create(tr.doc, insertAt))
  }
  view.dispatch(tr.scrollIntoView())
  view.focus()
  return true
}

export function insertImageBlock(editor: Editor, assetId: string, src?: string | null): boolean {
  const json = makeImageOutline({ assetId, src: src ?? null, alt: '', caption: '' })
  const block = editor.schema.nodeFromJSON(json)
  return insertBlockAfterActive(editor, block, true)
}

export function insertTableBlock(editor: Editor): boolean {
  const table = tableFromStrings(
    [
      ['列 1', '列 2', '列 3'],
      ['', '', ''],
      ['', '', '']
    ],
    true
  )
  const json = makeTableOutline(table)
  const block = editor.schema.nodeFromJSON(json)
  return insertBlockAfterActive(editor, block, true)
}

export function convertActiveToCode(editor: Editor): boolean {
  const view = editor.view
  const { state } = view
  const ctx = findOutlineContext(state.selection.$from)
  if (!ctx) return false
  if (ctx.bodyType === 'codeBlock') return true
  if (ctx.bodyType !== 'outlineBody' && ctx.bodyType !== 'quoteBody') return false
  const text = plainTextFromInline(
    ctx.body.content.content.map((n) => n.toJSON() as any)
  )
  const code = state.schema.nodes.codeBlock.create(
    { language: null },
    text ? [state.schema.text(text)] : []
  )
  const tr = state.tr.replaceWith(ctx.bodyPos, ctx.bodyPos + ctx.body.nodeSize, code)
  tr.setNodeMarkup(ctx.pos, undefined, { ...ctx.node.attrs, kind: 'code' })
  tr.setSelection(TextSelection.near(tr.doc.resolve(ctx.bodyPos + 1 + code.content.size)))
  view.dispatch(tr.scrollIntoView())
  view.focus()
  return true
}

export function convertActiveToQuote(editor: Editor): boolean {
  const view = editor.view
  const { state } = view
  const ctx = findOutlineContext(state.selection.$from)
  if (!ctx) return false
  if (ctx.bodyType === 'quoteBody') {
    const body = state.schema.nodes.outlineBody.create(ctx.body.attrs, ctx.body.content)
    const tr = state.tr.replaceWith(ctx.bodyPos, ctx.bodyPos + ctx.body.nodeSize, body)
    tr.setNodeMarkup(ctx.pos, undefined, { ...ctx.node.attrs, kind: 'text' })
    view.dispatch(tr)
    view.focus()
    return true
  }
  if (ctx.bodyType !== 'outlineBody') return false
  const body = state.schema.nodes.quoteBody.create(null, ctx.body.content)
  const tr = state.tr.replaceWith(ctx.bodyPos, ctx.bodyPos + ctx.body.nodeSize, body)
  tr.setNodeMarkup(ctx.pos, undefined, { ...ctx.node.attrs, kind: 'quote' })
  tr.setSelection(TextSelection.near(tr.doc.resolve(state.selection.from)))
  view.dispatch(tr)
  view.focus()
  return true
}

export function cycleActiveTodo(editor: Editor): boolean {
  const view = editor.view
  const ctx = findOutlineContext(view.state.selection.$from)
  if (!ctx) return false
  const current = ctx.node.attrs.checked
  const next = current === null || current === undefined ? false : current === false ? true : null
  const tr = view.state.tr.setNodeMarkup(ctx.pos, undefined, { ...ctx.node.attrs, checked: next })
  view.dispatch(tr)
  view.focus()
  return true
}

export function updateNoteById(view: EditorView, nodeId: string, note: string): boolean {
  const found = findNodePos(view.state.doc, nodeId)
  if (!found) return false
  const tr = view.state.tr.setNodeMarkup(found.pos, undefined, { ...found.node.attrs, note })
  tr.setMeta('addToHistory', false)
  view.dispatch(tr)
  return true
}

export function deleteActiveOutline(editor: Editor): boolean {
  const view = editor.view
  const { state } = view
  const ctx = findOutlineContext(state.selection.$from)
  if (!ctx) return false
  const tr = state.tr.delete(ctx.pos, ctx.pos + ctx.node.nodeSize)
  if (tr.doc.content.size < 2) {
    const fresh = freshOutline(state.schema, null)
    tr.insert(0, fresh)
    tr.setSelection(TextSelection.create(tr.doc, 2))
  } else {
    tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(ctx.pos, tr.doc.content.size - 1))))
  }
  view.dispatch(tr.scrollIntoView())
  view.focus()
  return true
}

export function insertParsedNodesAfterActive(editor: Editor, nodesJson: any[]): boolean {
  if (!nodesJson.length) return false
  const view = editor.view
  const { state } = view
  const nodes = nodesJson.map((json) => state.schema.nodeFromJSON(json))
  const ctx = findOutlineContext(state.selection.$from)
  const tr = state.tr
  if (!ctx) {
    let pos = tr.doc.content.size
    for (const n of nodes) {
      tr.insert(pos, n)
      pos += n.nodeSize
    }
    tr.setSelection(TextSelection.near(tr.doc.resolve(Math.max(2, pos - nodes[nodes.length - 1].nodeSize + 2))))
    view.dispatch(tr.scrollIntoView())
    return true
  }
  const replaceEmpty = ctx.bodyType === 'outlineBody' && ctx.body.content.size === 0 && ctx.node.childCount === 1
  if (replaceEmpty) {
    tr.replaceWith(ctx.pos, ctx.pos + ctx.node.nodeSize, nodes)
    const firstBodyStart = ctx.pos + 2
    tr.setSelection(TextSelection.near(tr.doc.resolve(firstBodyStart)))
  } else {
    const insertAt = ctx.pos + ctx.node.nodeSize
    nodes.forEach((n) => tr.insert(tr.mapping.map(insertAt), n))
    tr.setSelection(TextSelection.near(tr.doc.resolve(insertAt + 2)))
  }
  view.dispatch(tr.scrollIntoView())
  return true
}

const CODE_LANG_ALIASES: Record<string, string> = {
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  ts: 'typescript',
  tsx: 'typescript',
  py: 'python',
  python3: 'python',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  yml: 'yaml',
  html: 'xml',
  htm: 'xml',
  svg: 'xml',
  'c++': 'cpp',
  cc: 'cpp',
  hpp: 'cpp',
  cs: 'csharp',
  md: 'markdown',
  rb: 'ruby',
  rs: 'rust',
  kt: 'kotlin',
  kts: 'kotlin',
  golang: 'go',
  jsonc: 'json'
}

export function normalizeCodeLanguage(raw: string | null | undefined): string | null {
  const value = String(raw ?? '').trim().toLowerCase()
  if (!value) return null
  return CODE_LANG_ALIASES[value] ?? value
}

/** 在普通大纲节点里输入 ```lang 后按 Enter：转换为对应语言的代码块 */
export function handleCodeFenceEnter(view: EditorView): boolean {
  const { state } = view
  if (!state.selection.empty) return false
  const ctx = findOutlineContext(state.selection.$from)
  if (!ctx || ctx.bodyType !== 'outlineBody') return false
  const text = ctx.body.textContent.trim()
  const m = /^(?:```|~~~)\s*([A-Za-z0-9_+#.-]*)$/.exec(text)
  if (!m) return false
  const language = normalizeCodeLanguage(m[1])
  const code = state.schema.nodes.codeBlock.create({ language }, [])
  const tr = state.tr.replaceWith(ctx.bodyPos, ctx.bodyPos + ctx.body.nodeSize, code)
  tr.setNodeMarkup(ctx.pos, undefined, { ...ctx.node.attrs, kind: 'code' })
  tr.setSelection(TextSelection.near(tr.doc.resolve(ctx.bodyPos + 1)))
  view.dispatch(tr.scrollIntoView())
  return true
}

/** 在普通大纲节点开头输入 "> "：转换为引用节点 */
export function handleMarkdownQuoteShortcut(view: EditorView): boolean {
  const { state } = view
  if (!state.selection.empty) return false
  const ctx = findOutlineContext(state.selection.$from)
  if (!ctx || ctx.bodyType !== 'outlineBody') return false
  if (ctx.body.textContent !== '>') return false
  const quote = state.schema.nodes.quoteBody.create(null, [])
  const tr = state.tr.replaceWith(ctx.bodyPos, ctx.bodyPos + ctx.body.nodeSize, quote)
  tr.setNodeMarkup(ctx.pos, undefined, { ...ctx.node.attrs, kind: 'quote' })
  tr.setSelection(TextSelection.near(tr.doc.resolve(ctx.bodyPos + 1)))
  view.dispatch(tr.scrollIntoView())
  return true
}
