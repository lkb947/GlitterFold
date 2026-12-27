import type { Editor } from '@tiptap/core'
import { Slice, type Schema } from '@tiptap/pm/model'
import type { EditorView } from '@tiptap/pm/view'
import {
  OUTLINE_CLIPBOARD_MIME,
  decodeOutlineClipboardSlice,
  encodeOutlineClipboardSlice,
  prepareOutlineSliceForPaste,
  type OutlineSliceJson
} from '../../../core/outlineClipboard'
import { insertParsedNodesAfterActive } from './commands'

export const OUTLINE_CLIP_ATTR = 'data-glitterfold-clip'

function isWholeOutlineSlice(slice: Slice): boolean {
  if (slice.openStart !== 0 || slice.openEnd !== 0 || slice.content.childCount === 0) return false
  let allOutline = true
  slice.content.forEach((node) => {
    if (node.type.name !== 'outlineNode') allOutline = false
  })
  return allOutline
}

export function handleOutlineClipboardCopy(view: EditorView, event: ClipboardEvent, cut: boolean): boolean {
  const selection = view.state.selection
  if (selection.empty) return false
  const clipboard = event.clipboardData
  if (!clipboard) return false
  const slice = selection.content()
  let serialized: { dom: HTMLElement; text: string }
  try {
    serialized = view.serializeForClipboard(slice)
  } catch {
    return false
  }
  const sliceJson = slice.toJSON() as OutlineSliceJson | null
  const encoded = sliceJson ? encodeOutlineClipboardSlice(sliceJson) : null
  if (encoded) {
    const first = serialized.dom.firstElementChild
    if (first) first.setAttribute(OUTLINE_CLIP_ATTR, encoded)
  }
  event.preventDefault()
  clipboard.clearData()
  if (encoded) {
    try {
      clipboard.setData(OUTLINE_CLIPBOARD_MIME, encoded)
    } catch {
      // 个别平台不接受自定义 MIME，HTML 属性里仍保存着完整结构
    }
  }
  clipboard.setData('text/html', serialized.dom.innerHTML)
  clipboard.setData('text/plain', serialized.text)
  if (cut) {
    view.dispatch(view.state.tr.deleteSelection().scrollIntoView().setMeta('uiEvent', 'cut'))
  }
  return true
}

export function readOutlineClipboardPayload(clipboard: DataTransfer): OutlineSliceJson | null {
  let encoded = ''
  try {
    encoded = clipboard.getData(OUTLINE_CLIPBOARD_MIME) || ''
  } catch {
    encoded = ''
  }
  if (encoded) {
    const decoded = decodeOutlineClipboardSlice(encoded)
    if (decoded) return decoded
  }
  let html = ''
  try {
    html = clipboard.getData('text/html') || ''
  } catch {
    html = ''
  }
  if (!html || !html.includes(OUTLINE_CLIP_ATTR)) return null
  try {
    const doc = new DOMParser().parseFromString(html, 'text/html')
    const holder = doc.querySelector(`[${OUTLINE_CLIP_ATTR}]`)
    const value = holder?.getAttribute(OUTLINE_CLIP_ATTR)
    if (!value) return null
    return decodeOutlineClipboardSlice(value)
  } catch {
    return null
  }
}

export function clipboardHasOutlineHtml(clipboard: DataTransfer): boolean {
  try {
    const html = clipboard.getData('text/html') || ''
    return Boolean(html) && (html.includes('data-outline-node') || html.includes('data-outline-body'))
  } catch {
    return false
  }
}

export function sliceFromClipboardJson(schema: Schema, sliceJson: OutlineSliceJson): Slice | null {
  try {
    return Slice.fromJSON(schema, sliceJson as any)
  } catch {
    return null
  }
}

export function normalizePastedSlice(slice: Slice, schema: Schema): Slice {
  let json: OutlineSliceJson | null = null
  try {
    json = slice.toJSON() as OutlineSliceJson | null
  } catch {
    json = null
  }
  if (!json) return slice
  const prepared = prepareOutlineSliceForPaste(json)
  if (!prepared) return slice
  try {
    return Slice.fromJSON(schema, prepared as any)
  } catch {
    return slice
  }
}

export function insertOutlineSlice(editor: Editor, slice: Slice): boolean {
  if (!slice || slice.size <= 0) return false
  const view = editor.view
  const { state } = view
  if (isWholeOutlineSlice(slice) && state.selection.empty) {
    const nodesJson: any[] = []
    slice.content.forEach((node) => nodesJson.push(node.toJSON()))
    return insertParsedNodesAfterActive(editor, nodesJson)
  }
  const singleNode =
    slice.openStart === 0 && slice.openEnd === 0 && slice.content.childCount === 1 ? slice.content.firstChild : null
  const tr = singleNode
    ? state.tr.replaceSelectionWith(singleNode, false)
    : state.tr.replaceSelection(slice)
  view.dispatch(tr.scrollIntoView().setMeta('paste', true).setMeta('uiEvent', 'paste'))
  return true
}
