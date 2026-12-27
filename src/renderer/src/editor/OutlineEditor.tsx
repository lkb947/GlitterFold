import { useEffect, useImperativeHandle, useReducer, useRef, useState } from 'react'
import { EditorContent, useEditor } from '@tiptap/react'
import type { Editor } from '@tiptap/core'
import { TextSelection } from '@tiptap/pm/state'
import {
  Bold,
  CheckSquare,
  Code,
  Code2,
  Copy,
  IndentDecrease,
  IndentIncrease,
  Plus,
  Highlighter,
  ImagePlus,
  Italic,
  Link2,
  ListTodo,
  Palette,
  Quote,
  Redo2,
  RemoveFormatting,
  Strikethrough,
  StickyNote,
  Table2,
  Trash2,
  Underline as UnderlineIcon,
  Undo2,
  WrapText
} from 'lucide-react'
import type { PMDoc } from '@shared/types'
import { makeTextOutline, parseIndentedOutline } from '@shared/outline'
import { buildOutlineExtensions } from './extensions'
import {
  clipboardHasOutlineHtml,
  handleOutlineClipboardCopy,
  insertOutlineSlice,
  readOutlineClipboardPayload,
  sliceFromClipboardJson
} from './clipboard'
import {
  convertActiveToCode,
  convertActiveToQuote,
  cycleActiveTodo,
  deleteActiveOutline,
  findOutlineContext,
  focusNodeById,
  handleOutlineTab,
  insertImageBlock,
  insertParsedNodesAfterActive,
  insertSiblingAfterActive,
  insertTableBlock,
  updateNoteById
} from './commands'
import { errorMessage, useAppStore } from '../store'
import { isMobilePlatform } from '../platform'

export interface ActiveNodeInfo {
  id: string
  note: string
  checked: boolean | null
  kind: string
  bodyType: string
}

export interface OutlineEditorHandle {
  updateNote: (nodeId: string, note: string) => void
  deleteActiveNode: () => void
}

interface OutlineEditorProps {
  initialContent: PMDoc
  pendingFocusNodeId: string | null
  onFocusHandled: () => void
  onChange: (content: PMDoc) => void
  onActiveNodeChange: (info: ActiveNodeInfo | null) => void
  onRequestNote: () => void
  handleRef: React.MutableRefObject<OutlineEditorHandle | null>
}

const TEXT_COLORS = ['#1f2328', '#c92a2a', '#e8590c', '#2b8a3e', '#1864ab', '#6741d9', '#a61e4d', '#868e96']
const HIGHLIGHT_COLORS = ['#fff3a3', '#ffd8a8', '#d3f9d8', '#d0ebff', '#e5dbff', '#ffdeeb', '#e9ecef']

const CODE_LANGUAGES: { value: string; label: string }[] = [
  { value: '', label: '纯文本' },
  { value: 'javascript', label: 'JavaScript' },
  { value: 'typescript', label: 'TypeScript' },
  { value: 'python', label: 'Python' },
  { value: 'java', label: 'Java' },
  { value: 'c', label: 'C' },
  { value: 'cpp', label: 'C++' },
  { value: 'csharp', label: 'C#' },
  { value: 'go', label: 'Go' },
  { value: 'rust', label: 'Rust' },
  { value: 'php', label: 'PHP' },
  { value: 'ruby', label: 'Ruby' },
  { value: 'swift', label: 'Swift' },
  { value: 'kotlin', label: 'Kotlin' },
  { value: 'sql', label: 'SQL' },
  { value: 'bash', label: 'Shell / Bash' },
  { value: 'json', label: 'JSON' },
  { value: 'yaml', label: 'YAML' },
  { value: 'xml', label: 'HTML / XML' },
  { value: 'css', label: 'CSS' },
  { value: 'scss', label: 'SCSS' },
  { value: 'markdown', label: 'Markdown' },
  { value: 'diff', label: 'Diff' }
]

const MARKDOWN_PASTE_RE = /^(?:#{1,6}\s|```|~~~|>\s|\s*(?:[-*+]|\d+[.)])\s|\s*\|.+\|\s*$)/m

function looksLikeMarkdown(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed || !trimmed.includes('\n')) return false
  return MARKDOWN_PASTE_RE.test(trimmed)
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // fall through to execCommand
  }
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(ta)
    return ok
  } catch {
    return false
  }
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(reader.error ?? new Error('读取图片失败'))
    reader.readAsDataURL(file)
  })
}

function reportActiveFromEditor(editor: Editor | null, callback: (info: ActiveNodeInfo | null) => void): void {
  if (!editor) {
    callback(null)
    return
  }
  const ctx = findOutlineContext(editor.state.selection.$from)
  if (!ctx) {
    callback(null)
    return
  }
  callback({
    id: String(ctx.node.attrs.id || ''),
    note: String(ctx.node.attrs.note || ''),
    checked: ctx.node.attrs.checked ?? null,
    kind: String(ctx.node.attrs.kind || 'text'),
    bodyType: ctx.bodyType
  })
}

export function OutlineEditor({
  initialContent,
  pendingFocusNodeId,
  onFocusHandled,
  onChange,
  onActiveNodeChange,
  onRequestNote,
  handleRef
}: OutlineEditorProps) {
  const editorRef = useRef<Editor | null>(null)
  const onChangeRef = useRef(onChange)
  const onActiveRef = useRef(onActiveNodeChange)
  const onRequestNoteRef = useRef(onRequestNote)
  const onFocusHandledRef = useRef(onFocusHandled)
  onChangeRef.current = onChange
  onActiveRef.current = onActiveNodeChange
  onRequestNoteRef.current = onRequestNote
  onFocusHandledRef.current = onFocusHandled

  const [, forceRender] = useReducer((x: number) => x + 1, 0)
  const [palette, setPalette] = useState<'color' | 'highlight' | null>(null)
  const [codeWrap, setCodeWrap] = useState(() => localStorage.getItem('gf-code-wrap') === '1')
  const toolbarRef = useRef<HTMLDivElement>(null)

  const editor = useEditor({
    extensions: buildOutlineExtensions(),
    content: initialContent as any,
    editorProps: {
      attributes: {
        class: 'gf-editor',
        spellcheck: 'false'
      },
      handleDOMEvents: {
        copy: (view, event) => handleOutlineClipboardCopy(view, event as ClipboardEvent, false),
        cut: (view, event) => handleOutlineClipboardCopy(view, event as ClipboardEvent, true)
      },
      handlePaste(view, event) {
        const ed = editorRef.current
        const clipboard = event.clipboardData
        if (!ed || !clipboard) return false
        const files = Array.from(clipboard.files ?? []).filter((f) => f.type.startsWith('image/'))
        if (files.length) {
          event.preventDefault()
          void (async () => {
            for (const file of files) {
              try {
                const dataUrl = await fileToDataUrl(file)
                const asset = await window.glitterfold.assets.saveBase64(dataUrl, file.name || 'pasted-image.png')
                insertImageBlock(ed, asset.id)
              } catch (err) {
                useAppStore.getState().toast(`粘贴图片失败：${errorMessage(err)}`, 'error')
              }
            }
          })()
          return true
        }
        const richPayload = readOutlineClipboardPayload(clipboard)
        if (richPayload) {
          const pasted = sliceFromClipboardJson(view.state.schema, richPayload)
          if (pasted && insertOutlineSlice(ed, pasted)) {
            event.preventDefault()
            return true
          }
        }
        if (clipboardHasOutlineHtml(clipboard)) {
          // 交给 ProseMirror 按 HTML 解析结构，保留加粗、颜色、高亮、链接等行内样式
          return false
        }
        const text = clipboard.getData('text/plain')
        if (!text) return false
        event.preventDefault()
        if (!text.includes('\n')) {
          const sel = view.state.selection
          if (sel instanceof TextSelection) {
            view.dispatch(view.state.tr.insertText(text, sel.from, sel.to).scrollIntoView())
          } else {
            insertParsedNodesAfterActive(ed, [makeTextOutline(text)] as any)
          }
          return true
        }
        if (looksLikeMarkdown(text)) {
          void (async () => {
            try {
              const res = await window.glitterfold.workspace.markdownToContent(text)
              const nodes = res.content.content ?? []
              if (nodes.length) insertParsedNodesAfterActive(ed, nodes as any)
            } catch (err) {
              useAppStore.getState().toast(`解析 Markdown 失败：${errorMessage(err)}`, 'error')
            }
          })()
          return true
        }
        const nodes = parseIndentedOutline(text)
        if (nodes.length) insertParsedNodesAfterActive(ed, nodes as any)
        return true
      }
    },
    onUpdate({ editor: ed }) {
      reportActiveFromEditor(ed, onActiveRef.current)
      onChangeRef.current(ed.getJSON() as PMDoc)
    },
    onSelectionUpdate({ editor: ed }) {
      reportActiveFromEditor(ed, onActiveRef.current)
    }
  })

  useEffect(() => {
    editorRef.current = editor ?? null
    if (editor) reportActiveFromEditor(editor, onActiveRef.current)
    return () => {
      if (editorRef.current === editor) editorRef.current = null
    }
  }, [editor])

  useEffect(() => {
    if (!editor) return
    const handler = () => forceRender()
    editor.on('transaction', handler)
    return () => {
      editor.off('transaction', handler)
    }
  }, [editor])

  useEffect(() => {
    if (!editor || !pendingFocusNodeId) return
    const ok = focusNodeById(editor, pendingFocusNodeId)
    if (ok) {
      reportActiveFromEditor(editor, onActiveRef.current)
    }
    onFocusHandledRef.current()
  }, [editor, pendingFocusNodeId])

  useEffect(() => {
    const handler = (event: Event) => {
      const ed = editorRef.current
      const nodeId = (event as CustomEvent).detail?.nodeId as string | undefined
      if (!ed || !nodeId) return
      focusNodeById(ed, nodeId)
      reportActiveFromEditor(ed, onActiveRef.current)
      onRequestNoteRef.current()
    }
    window.addEventListener('gf-open-note', handler as EventListener)
    return () => window.removeEventListener('gf-open-note', handler as EventListener)
  }, [])

  useEffect(() => {
    if (!palette) return
    const handler = (e: MouseEvent) => {
      if (toolbarRef.current && !(e.target instanceof Node && toolbarRef.current.contains(e.target))) {
        setPalette(null)
      }
    }
    window.addEventListener('mousedown', handler)
    return () => window.removeEventListener('mousedown', handler)
  }, [palette])

  useImperativeHandle(handleRef, () => ({
    updateNote(nodeId: string, note: string) {
      const ed = editorRef.current
      if (ed) updateNoteById(ed.view, nodeId, note)
    },
    deleteActiveNode() {
      const ed = editorRef.current
      if (ed) deleteActiveOutline(ed)
    }
  }))

  if (!editor) {
    return <div className="editor-loading">正在准备编辑器…</div>
  }

  const promptDialog = useAppStore.getState().promptDialog
  const toast = useAppStore.getState().toast
  const ctx = findOutlineContext(editor.state.selection.$from)
  const activeKind = String(ctx?.node.attrs?.kind || 'text')
  const activeNote = String(ctx?.node.attrs?.note || '').trim()
  const activeChecked = ctx?.node.attrs?.checked ?? null
  const inTable = ctx?.bodyType === 'table'
  const inCode = ctx?.bodyType === 'codeBlock'
  const activeLanguage = inCode ? String(editor.getAttributes('codeBlock').language || '') : ''
  const codeText = inCode && ctx ? ctx.body.textContent : ''
  const linkHref = String(editor.getAttributes('link').href || '')

  const editLink = async () => {
    const current = linkHref || ''
    const input = await promptDialog({
      title: current ? '编辑链接' : '插入链接',
      message: current ? '修改或替换链接地址' : '选中文字后添加链接；未选中时会插入链接文字',
      defaultValue: current || 'https://',
      placeholder: 'https://example.com',
      confirmLabel: '应用'
    })
    if (input == null) return
    let url = input.trim()
    if (!url) return
    if (!/^(https?:|mailto:)/i.test(url)) url = `https://${url}`
    if (!/^(https?:|mailto:)/i.test(url)) {
      toast('链接格式不正确', 'error')
      return
    }
    if (editor.state.selection.empty) {
      editor.chain().focus().insertContent({ type: 'text', text: url, marks: [{ type: 'link', attrs: { href: url } }] }).run()
    } else {
      editor.chain().focus().extendMarkRange('link').setLink({ href: url }).run()
    }
  }

  const pickAndInsertImages = async () => {
    try {
      const assets = await window.glitterfold.assets.pickImages()
      if (!assets.length) return
      const ed = editorRef.current
      if (!ed) return
      for (const asset of assets) insertImageBlock(ed, asset.id)
      toast(`已插入 ${assets.length} 张图片`, 'success')
    } catch (err) {
      toast(`插入图片失败：${errorMessage(err)}`, 'error')
    }
  }

  const btn = (active: boolean) => `tool-btn ${active ? 'is-active' : ''}`
  const mobile = isMobilePlatform()

  return (
    <div className={`outline-editor ${codeWrap ? 'code-wrap' : ''}`}>
      <div
        className="editor-toolbar"
        ref={toolbarRef}
        onMouseDown={(e) => {
          e.stopPropagation()
          const target = e.target as HTMLElement
          if (target.closest('button')) e.preventDefault()
        }}
      >
        <div className="tool-group">
          <button className="tool-btn" title="撤销（Ctrl+Z）" onClick={() => editor.chain().focus().undo().run()}>
            <Undo2 size={16} />
          </button>
          <button className="tool-btn" title="重做（Ctrl+Shift+Z）" onClick={() => editor.chain().focus().redo().run()}>
            <Redo2 size={16} />
          </button>
        </div>
        <div className="tool-sep" />
        <div className="tool-group">
          <button className={btn(editor.isActive('bold'))} title="加粗（Ctrl+B）" onClick={() => editor.chain().focus().toggleBold().run()}>
            <Bold size={16} />
          </button>
          <button className={btn(editor.isActive('italic'))} title="斜体（Ctrl+I）" onClick={() => editor.chain().focus().toggleItalic().run()}>
            <Italic size={16} />
          </button>
          <button className={btn(editor.isActive('underline'))} title="下划线（Ctrl+U）" onClick={() => editor.chain().focus().toggleUnderline().run()}>
            <UnderlineIcon size={16} />
          </button>
          <button className={btn(editor.isActive('strike'))} title="删除线" onClick={() => editor.chain().focus().toggleStrike().run()}>
            <Strikethrough size={16} />
          </button>
          <button className={btn(editor.isActive('code'))} title="行内代码" onClick={() => editor.chain().focus().toggleCode().run()}>
            <Code size={16} />
          </button>
          <button
            className={btn(editor.isActive('link'))}
            title={linkHref ? `编辑链接：${linkHref}` : '插入链接'}
            onClick={() => void editLink()}
          >
            <Link2 size={16} />
          </button>
          {editor.isActive('link') ? (
            <button className="tool-btn" title="取消链接" onClick={() => editor.chain().focus().extendMarkRange('link').unsetLink().run()}>
              <RemoveFormatting size={16} />
            </button>
          ) : null}
        </div>
        <div className="tool-sep" />
        <div className="tool-group">
          <div className="palette-wrap">
            <button
              className={btn(palette === 'color')}
              title="文字颜色"
              onClick={() => setPalette(palette === 'color' ? null : 'color')}
            >
              <Palette size={16} />
            </button>
            {palette === 'color' ? (
              <div className="palette-pop">
                {TEXT_COLORS.map((color) => (
                  <button
                    key={color}
                    className="swatch"
                    style={{ background: color }}
                    title={color}
                    onClick={() => {
                      editor.chain().focus().setColor(color).run()
                      setPalette(null)
                    }}
                  />
                ))}
                <button
                  className="palette-clear"
                  onClick={() => {
                    editor.chain().focus().unsetColor().run()
                    setPalette(null)
                  }}
                >
                  默认
                </button>
              </div>
            ) : null}
          </div>
          <div className="palette-wrap">
            <button
              className={btn(palette === 'highlight')}
              title="高亮"
              onClick={() => setPalette(palette === 'highlight' ? null : 'highlight')}
            >
              <Highlighter size={16} />
            </button>
            {palette === 'highlight' ? (
              <div className="palette-pop">
                {HIGHLIGHT_COLORS.map((color) => (
                  <button
                    key={color}
                    className="swatch"
                    style={{ background: color }}
                    title={color}
                    onClick={() => {
                      editor.chain().focus().setHighlight({ color }).run()
                      setPalette(null)
                    }}
                  />
                ))}
                <button
                  className="palette-clear"
                  onClick={() => {
                    editor.chain().focus().unsetHighlight().run()
                    setPalette(null)
                  }}
                >
                  清除
                </button>
              </div>
            ) : null}
          </div>
          <button className="tool-btn" title="清除格式" onClick={() => editor.chain().focus().unsetAllMarks().run()}>
            <RemoveFormatting size={16} />
          </button>
        </div>
        <div className="tool-sep" />
        <div className="tool-group">
          <button
            className={btn(activeChecked !== null)}
            title={`待办（当前：${activeChecked === null ? '普通节点' : activeChecked ? '已完成' : '未完成'}，点击切换）`}
            onClick={() => cycleActiveTodo(editor)}
          >
            {activeChecked !== null ? <ListTodo size={16} /> : <CheckSquare size={16} />}
          </button>
          <button
            className={btn(Boolean(activeNote))}
            title={activeNote ? '编辑当前节点备注' : '为当前节点添加备注'}
            onClick={() => onRequestNoteRef.current()}
          >
            <StickyNote size={16} />
          </button>
          <button className={btn(activeKind === 'code' || inCode)} title="切换为代码块" onClick={() => convertActiveToCode(editor)}>
            <Code2 size={16} />
          </button>
          <button className={btn(activeKind === 'quote')} title="切换为引用" onClick={() => convertActiveToQuote(editor)}>
            <Quote size={16} />
          </button>
          <button className={btn(inTable)} title="在下方插入表格" onClick={() => insertTableBlock(editor)}>
            <Table2 size={16} />
          </button>
          <button className="tool-btn" title="插入图片（也可直接粘贴截图）" onClick={() => void pickAndInsertImages()}>
            <ImagePlus size={16} />
          </button>
        </div>
        {inCode ? (
          <>
            <div className="tool-sep" />
            <div className="tool-group code-tools">
              <select
                className="code-lang-select"
                title="代码语言（用于语法高亮）"
                value={CODE_LANGUAGES.some((l) => l.value === activeLanguage) ? activeLanguage : activeLanguage || ''}
                onChange={(e) => {
                  const value = e.target.value
                  editor.chain().focus().updateAttributes('codeBlock', { language: value || null }).run()
                }}
              >
                {CODE_LANGUAGES.map((lang) => (
                  <option key={lang.value} value={lang.value}>
                    {lang.label}
                  </option>
                ))}
                {activeLanguage && !CODE_LANGUAGES.some((l) => l.value === activeLanguage) ? (
                  <option value={activeLanguage}>{activeLanguage}</option>
                ) : null}
              </select>
              <button
                className={btn(codeWrap)}
                title={codeWrap ? '关闭自动换行' : '开启自动换行'}
                onClick={() => {
                  setCodeWrap((prev) => {
                    const next = !prev
                    localStorage.setItem('gf-code-wrap', next ? '1' : '0')
                    return next
                  })
                }}
              >
                <WrapText size={16} />
              </button>
              <button
                className="tool-btn"
                title="复制代码"
                onClick={() => {
                  void (async () => {
                    const ok = await copyText(codeText)
                    toast(ok ? '已复制代码' : '复制失败', ok ? 'success' : 'error')
                  })()
                }}
              >
                <Copy size={16} />
              </button>
            </div>
          </>
        ) : null}
        <div className="tool-spacer" />
        <button className="tool-btn tool-danger" title="删除当前节点" onClick={() => deleteActiveOutline(editor)}>
          <Trash2 size={16} />
        </button>
      </div>

      <div className="editor-scroll">
        <div className="editor-paper">
          <EditorContent editor={editor} />
        </div>
      </div>

      {mobile ? (
        <div
          className="mobile-editor-bar"
          onMouseDown={(e) => {
            e.preventDefault()
            e.stopPropagation()
          }}
        >
          <button className="mobile-bar-btn" onClick={() => handleOutlineTab(editor.view, false)}>
            <IndentDecrease size={18} />
            <span>提升</span>
          </button>
          <button className="mobile-bar-btn" onClick={() => handleOutlineTab(editor.view, true)}>
            <IndentIncrease size={18} />
            <span>缩进</span>
          </button>
          <button className="mobile-bar-btn" onClick={() => insertSiblingAfterActive(editor.view)}>
            <Plus size={18} />
            <span>新节点</span>
          </button>
          <button className={btn(activeChecked !== null).replace('tool-btn', 'mobile-bar-btn')} onClick={() => cycleActiveTodo(editor)}>
            <ListTodo size={18} />
            <span>待办</span>
          </button>
          <button className="mobile-bar-btn" onClick={() => onRequestNoteRef.current()}>
            <StickyNote size={18} />
            <span>备注</span>
          </button>
          <button className="mobile-bar-btn" onClick={() => void pickAndInsertImages()}>
            <ImagePlus size={18} />
            <span>图片</span>
          </button>
          <button className="mobile-bar-btn mobile-bar-danger" onClick={() => deleteActiveOutline(editor)}>
            <Trash2 size={18} />
            <span>删除</span>
          </button>
        </div>
      ) : null}

      <div className="editor-hint">
        <span><kbd>Enter</kbd> 新建节点</span>
        <span><kbd>Tab</kbd> 缩进</span>
        <span><kbd>Shift Tab</kbd> 提升</span>
        <span><kbd>Alt ↑↓</kbd> 移动</span>
        <span><kbd>Ctrl Enter</kbd> 下方新节点</span>
        <span><kbd>[] + 空格</kbd> 待办</span>
        <span><kbd>```</kbd> + Enter 代码块</span>
        <span><kbd>&gt; + 空格</kbd> 引用</span>
      </div>
    </div>
  )
}
