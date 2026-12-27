import { mergeAttributes, Node as TiptapNode, type Editor, type NodeViewRendererProps } from '@tiptap/core'
import type { NodeView } from '@tiptap/pm/view'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import type { Node as PMNode } from '@tiptap/pm/model'
import { resolveAssetSrc } from '../lib/assetUrl'
import { normalizePastedSlice } from './clipboard'
import StarterKit from '@tiptap/starter-kit'
import { Underline } from '@tiptap/extension-underline'
import { Link } from '@tiptap/extension-link'
import { TextStyle } from '@tiptap/extension-text-style'
import { Color } from '@tiptap/extension-color'
import { Highlight } from '@tiptap/extension-highlight'
import { CodeBlockLowlight } from '@tiptap/extension-code-block-lowlight'
import { common, createLowlight } from 'lowlight'
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table'
import {
  handleCodeFenceEnter,
  handleMarkdownQuoteShortcut,
  handleOutlineBackspace,
  handleOutlineEnter,
  handleOutlineTab,
  handleTodoInputRule,
  insertSiblingAfterActive,
  moveNodeById,
  moveOutlineNode,
  setCheckedById,
  toggleFoldById,
  type DropPosition
} from './commands'

const lowlight = createLowlight(common)

// 禁用内置 markdown 围栏输入规则：大纲结构里由 OutlineKeyboard 负责把节点连同 kind 一起转换
const OutlineCodeBlock = CodeBlockLowlight.extend({
  addInputRules() {
    return []
  }
})

export const OutlineDocument = TiptapNode.create({
  name: 'doc',
  topNode: true,
  content: 'outlineNode+'
})

export const OutlineBody = TiptapNode.create({
  name: 'outlineBody',
  group: 'block',
  content: 'inline*',
  parseHTML() {
    return [{ tag: 'div[data-outline-body]' }]
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { class: 'outline-body', 'data-outline-body': '' }), 0]
  }
})

export const QuoteBody = TiptapNode.create({
  name: 'quoteBody',
  group: 'block',
  content: 'inline*',
  parseHTML() {
    return [{ tag: 'blockquote[data-quote-body]' }]
  },
  renderHTML({ HTMLAttributes }) {
    return ['blockquote', mergeAttributes(HTMLAttributes, { class: 'outline-quote', 'data-quote-body': '' }), 0]
  }
})

export const ImageBlock = TiptapNode.create({
  name: 'imageBlock',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: false,
  addAttributes() {
    return {
      assetId: { default: null },
      src: { default: null },
      alt: { default: '' },
      caption: { default: '' },
      width: { default: null },
      height: { default: null }
    }
  },
  parseHTML() {
    return [{ tag: 'figure[data-image-block]' }]
  },
  renderHTML({ node, HTMLAttributes }) {
    const attrs = node.attrs
    const src = resolveAssetSrc(attrs.assetId ? `asset://local/${encodeURIComponent(String(attrs.assetId))}` : attrs.src || '')
    const children: any[] = []
    if (src) {
      children.push(['img', { src, alt: String(attrs.alt || attrs.caption || '图片'), loading: 'lazy' }])
    } else {
      children.push(['div', { class: 'image-missing' }, '图片不可用'])
    }
    const caption = String(attrs.caption || '').trim()
    if (caption) children.push(['figcaption', {}, caption])
    return [
      'figure',
      mergeAttributes(HTMLAttributes, { class: 'outline-image', 'data-image-block': '' }),
      ...children
    ]
  }
})

const GRIP_SVG =
  '<svg width="12" height="16" viewBox="0 0 12 16" aria-hidden="true"><circle cx="3" cy="3" r="1.4"/><circle cx="9" cy="3" r="1.4"/><circle cx="3" cy="8" r="1.4"/><circle cx="9" cy="8" r="1.4"/><circle cx="3" cy="13" r="1.4"/><circle cx="9" cy="13" r="1.4"/></svg>'
const NOTE_SVG =
  '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16v11H8l-4 4z"/><path d="M8 9h8M8 12h5"/></svg>'

class OutlineNodeView implements NodeView {
  dom: HTMLElement
  contentDOM: HTMLElement
  private node: PMNode
  private editor: Editor
  private getPos: () => number | undefined
  private controls: HTMLElement
  private foldBtn: HTMLButtonElement
  private bulletBtn: HTMLButtonElement
  private handleBtn: HTMLButtonElement
  private checkbox: HTMLInputElement
  private noteBtn: HTMLButtonElement
  private dropZone: DropPosition | null = null

  constructor(node: PMNode, editor: Editor, getPos: () => number | undefined) {
    this.node = node
    this.editor = editor
    this.getPos = getPos
    const id = String(node.attrs.id || '')

    this.dom = document.createElement('div')
    this.dom.className = 'outline-node'
    this.dom.dataset.nodeId = id

    this.controls = document.createElement('div')
    this.controls.className = 'outline-controls'
    this.controls.contentEditable = 'false'
    this.controls.spellcheck = false

    this.handleBtn = document.createElement('button')
    this.handleBtn.type = 'button'
    this.handleBtn.className = 'outline-handle'
    this.handleBtn.title = '拖动排序'
    this.handleBtn.tabIndex = -1
    this.handleBtn.innerHTML = GRIP_SVG
    this.handleBtn.draggable = true

    this.foldBtn = document.createElement('button')
    this.foldBtn.type = 'button'
    this.foldBtn.className = 'outline-fold'
    this.foldBtn.title = '折叠 / 展开'
    this.foldBtn.tabIndex = -1
    this.foldBtn.textContent = '▾'

    this.checkbox = document.createElement('input')
    this.checkbox.type = 'checkbox'
    this.checkbox.className = 'outline-checkbox'
    this.checkbox.tabIndex = -1
    this.checkbox.title = '切换完成状态'

    this.bulletBtn = document.createElement('button')
    this.bulletBtn.type = 'button'
    this.bulletBtn.className = 'outline-bullet'
    this.bulletBtn.title = '折叠 / 展开'
    this.bulletBtn.tabIndex = -1
    this.bulletBtn.innerHTML = '<span class="dot"></span>'

    this.noteBtn = document.createElement('button')
    this.noteBtn.type = 'button'
    this.noteBtn.className = 'outline-note-badge'
    this.noteBtn.title = '查看 / 编辑备注'
    this.noteBtn.tabIndex = -1
    this.noteBtn.innerHTML = NOTE_SVG

    this.controls.append(this.handleBtn, this.foldBtn, this.bulletBtn, this.checkbox, this.noteBtn)

    this.contentDOM = document.createElement('div')
    this.contentDOM.className = 'outline-content'
    this.dom.append(this.controls, this.contentDOM)

    // 保持编辑器选区，避免点击控件时失焦；拖动手柄不能 preventDefault，否则原生拖拽无法启动
    for (const el of [this.foldBtn, this.bulletBtn, this.noteBtn]) {
      el.addEventListener('mousedown', (e) => e.preventDefault())
    }
    this.checkbox.addEventListener('mousedown', (e) => e.stopPropagation())
    this.checkbox.addEventListener('click', (e) => e.stopPropagation())

    this.foldBtn.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      toggleFoldById(this.editor.view, id)
    })
    this.bulletBtn.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      if (this.node.childCount > 1) toggleFoldById(this.editor.view, id)
    })
    this.checkbox.addEventListener('change', () => {
      setCheckedById(this.editor.view, id, this.checkbox.checked)
    })
    this.noteBtn.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      window.dispatchEvent(new CustomEvent('gf-open-note', { detail: { nodeId: id } }))
    })

    this.handleBtn.addEventListener('dragstart', (e) => {
      const dt = (e as DragEvent).dataTransfer
      if (!dt) return
      dt.setData('application/x-glitterfold-node', id)
      dt.effectAllowed = 'move'
      this.dom.classList.add('is-dragging')
      e.stopPropagation()
    })
    this.handleBtn.addEventListener('dragend', () => {
      this.dom.classList.remove('is-dragging')
      this.clearDropZone()
    })

    this.dom.addEventListener('dragover', (e) => this.onDragOver(e))
    this.dom.addEventListener('dragenter', (e) => {
      if (e.dataTransfer?.types.includes('application/x-glitterfold-node')) {
        e.preventDefault()
      }
    })
    this.dom.addEventListener('dragleave', (e) => {
      if (!this.dom.contains(e.relatedTarget as Node | null)) this.clearDropZone()
    })
    this.dom.addEventListener('drop', (e) => this.onDrop(e))

    this.sync()
  }

  private rowRect(): DOMRect {
    const first = this.contentDOM.firstElementChild as HTMLElement | null
    return (first?.getBoundingClientRect() ?? this.dom.getBoundingClientRect()) as DOMRect
  }

  private onDragOver(e: DragEvent): void {
    if (!e.dataTransfer?.types.includes('application/x-glitterfold-node')) return
    e.preventDefault()
    e.stopPropagation()
    const rect = this.rowRect()
    const y = e.clientY - rect.top
    const threshold = Math.min(12, rect.height * 0.3)
    let zone: DropPosition
    if (y < threshold) zone = 'before'
    else if (y > rect.height - threshold) zone = 'after'
    else zone = 'inside'
    if (this.dropZone !== zone) {
      this.clearDropZone()
      this.dropZone = zone
      this.dom.classList.add(`drop-${zone}`)
    }
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
  }

  private onDrop(e: DragEvent): void {
    const dt = e.dataTransfer
    if (!dt) return
    const dragId = dt.getData('application/x-glitterfold-node')
    if (!dragId) return
    e.preventDefault()
    e.stopPropagation()
    const zone = this.dropZone
    this.clearDropZone()
    const targetId = String(this.node.attrs.id || '')
    if (zone) moveNodeById(this.editor.view, dragId, targetId, zone)
  }

  private clearDropZone(): void {
    this.dropZone = null
    this.dom.classList.remove('drop-before', 'drop-after', 'drop-inside')
  }

  private sync(): void {
    const attrs = this.node.attrs
    const kind = String(attrs.kind || 'text')
    const id = String(attrs.id || '')
    this.dom.dataset.nodeId = id
    this.dom.dataset.kind = kind
    this.dom.dataset.folded = attrs.folded ? 'true' : 'false'
    this.dom.classList.toggle('is-folded', Boolean(attrs.folded))
    this.dom.classList.toggle('is-done', attrs.checked === true)
    this.dom.classList.toggle('is-todo', attrs.checked === true || attrs.checked === false)
    const hasChildren = this.node.childCount > 1
    this.foldBtn.style.visibility = hasChildren ? 'visible' : 'hidden'
    this.foldBtn.textContent = attrs.folded ? '▸' : '▾'
    const isTodo = attrs.checked === true || attrs.checked === false
    this.checkbox.style.display = isTodo ? 'inline-block' : 'none'
    this.checkbox.checked = attrs.checked === true
    this.bulletBtn.style.display = isTodo ? 'none' : 'inline-flex'
    const note = String(attrs.note || '').trim()
    this.noteBtn.style.display = note ? 'inline-flex' : 'none'
    this.noteBtn.title = note ? `备注：${note.slice(0, 60)}${note.length > 60 ? '…' : ''}` : '添加备注'
  }

  update(node: PMNode): boolean {
    if (node.type.name !== 'outlineNode') return false
    this.node = node
    this.sync()
    return true
  }

  stopEvent(event: Event): boolean {
    const target = event.target as Node | null
    return Boolean(target && this.controls.contains(target))
  }

  ignoreMutation(mutation: { type: string; target: Node }): boolean {
    if (mutation.type === 'selection') return true
    if (mutation.type === 'attributes') {
      return mutation.target === this.dom || this.controls.contains(mutation.target)
    }
    return false
  }

  destroy(): void {
    this.clearDropZone()
  }
}

export const OutlineNode = TiptapNode.create({
  name: 'outlineNode',
  group: 'block',
  defining: true,
  content: '(outlineBody | quoteBody | codeBlock | imageBlock | table) outlineNode*',
  addAttributes() {
    return {
      id: { default: null },
      note: { default: '' },
      folded: { default: false },
      checked: { default: null },
      kind: { default: 'text' },
      mubuId: { default: null }
    }
  },
  parseHTML() {
    return [{ tag: 'div[data-outline-node]' }]
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { class: 'outline-node', 'data-outline-node': '' }), 0]
  },
  addNodeView() {
    return (props: NodeViewRendererProps) => {
      const getPos = typeof props.getPos === 'function' ? (props.getPos as () => number | undefined) : () => undefined
      return new OutlineNodeView(props.node, props.editor as Editor, getPos)
    }
  }
})

export const OutlineKeyboard = TiptapNode.create({
  name: 'outlineKeyboard',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('outline-keyboard'),
        props: {
          handleKeyDown(view, event) {
            if (event.isComposing || view.composing) return false
            const mod = event.ctrlKey || event.metaKey
            if (event.key === 'Enter') {
              if (mod && !event.shiftKey && !event.altKey) {
                return insertSiblingAfterActive(view)
              }
              if (event.shiftKey || mod || event.altKey) return false
              if (handleCodeFenceEnter(view)) return true
              return handleOutlineEnter(view)
            }
            if (event.key === 'Tab') {
              return handleOutlineTab(view, !event.shiftKey)
            }
            if (event.key === 'Backspace' && !mod && !event.altKey) {
              return handleOutlineBackspace(view)
            }
            if (event.altKey && !mod && event.key === 'ArrowUp') {
              return moveOutlineNode(view, -1)
            }
            if (event.altKey && !mod && event.key === 'ArrowDown') {
              return moveOutlineNode(view, 1)
            }
            return false
          },
          handleTextInput(view, from, to, text) {
            if (handleTodoInputRule(view, from, to, text)) return true
            if (text === ' ' && handleMarkdownQuoteShortcut(view)) return true
            return false
          }
        }
      })
    ]
  }
})

export const OutlinePasteNormalizer = TiptapNode.create({
  name: 'outlinePasteNormalizer',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('outline-paste-normalizer'),
        props: {
          transformPasted(slice, view) {
            return normalizePastedSlice(slice, view.state.schema)
          }
        }
      })
    ]
  }
})

export function buildOutlineExtensions() {
  return [
    StarterKit.configure({
      document: false,
      heading: false,
      blockquote: false,
      bulletList: false,
      orderedList: false,
      listItem: false,
      listKeymap: false,
      horizontalRule: false,
      link: false,
      underline: false,
      trailingNode: false,
      codeBlock: false
    }),
    OutlineCodeBlock.configure({
      lowlight,
      defaultLanguage: null,
      languageClassPrefix: 'language-',
      HTMLAttributes: { class: 'outline-code' }
    }),
    OutlineDocument,
    OutlineNode,
    OutlineBody,
    QuoteBody,
    ImageBlock,
    OutlineKeyboard,
    OutlinePasteNormalizer,
    Underline,
    Link.configure({ openOnClick: false, autolink: true, linkOnPaste: false }),
    TextStyle,
    Color,
    Highlight.configure({ multicolor: true }),
    Table.configure({ resizable: false, allowTableNodeSelection: true }),
    TableRow,
    TableHeader,
    TableCell
  ]
}
