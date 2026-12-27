import type { PMNode } from '../shared/types'
import { cloneOutlineNode } from '../shared/outline'

export const OUTLINE_CLIPBOARD_MIME = 'application/x-glitterfold-outline+json'
export const OUTLINE_CLIPBOARD_FORMAT = 'glitterfold-outline'
export const OUTLINE_CLIPBOARD_VERSION = 1

export interface OutlineSliceJson {
  content: PMNode[]
  openStart?: number
  openEnd?: number
}

interface OutlineClipboardPayload {
  format: string
  version: number
  slice: OutlineSliceJson
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i)
  return out
}

function isNodeLike(value: unknown): value is PMNode {
  return Boolean(value && typeof value === 'object' && typeof (value as PMNode).type === 'string')
}

function sliceEdgeDepth(node: PMNode | undefined, edge: 'first' | 'last'): number {
  let depth = 0
  let current: PMNode | undefined = node
  while (current && Array.isArray(current.content)) {
    depth += 1
    if (!current.content.length) break
    current = edge === 'first' ? current.content[0] : current.content[current.content.length - 1]
  }
  return depth
}

function normalizeSliceJson(raw: unknown): OutlineSliceJson | null {
  if (!raw || typeof raw !== 'object') return null
  const value = raw as Record<string, unknown>
  if (!Array.isArray(value.content)) return null
  const content = value.content.filter(isNodeLike)
  if (!content.length) return null
  const rawStart = typeof value.openStart === 'number' && Number.isFinite(value.openStart) ? Math.max(0, Math.trunc(value.openStart)) : 0
  const rawEnd = typeof value.openEnd === 'number' && Number.isFinite(value.openEnd) ? Math.max(0, Math.trunc(value.openEnd)) : 0
  const openStart = Math.min(rawStart, sliceEdgeDepth(content[0], 'first'))
  const openEnd = Math.min(rawEnd, sliceEdgeDepth(content[content.length - 1], 'last'))
  const prepared = content.map((node) => cloneOutlineNode(node, { freshIds: true, unfold: true }))
  return {
    content: prepared,
    ...(openStart ? { openStart } : {}),
    ...(openEnd ? { openEnd } : {})
  }
}

/** 把复制出来的 ProseMirror Slice 编码成可放进剪贴板的字符串（同时用于自定义 MIME 与 HTML 属性） */
export function encodeOutlineClipboardSlice(sliceJson: unknown): string | null {
  if (!sliceJson || typeof sliceJson !== 'object') return null
  const value = sliceJson as Record<string, unknown>
  if (!Array.isArray(value.content) || !value.content.length) return null
  const payload: OutlineClipboardPayload = {
    format: OUTLINE_CLIPBOARD_FORMAT,
    version: OUTLINE_CLIPBOARD_VERSION,
    slice: sliceJson as OutlineSliceJson
  }
  try {
    return bytesToBase64(new TextEncoder().encode(JSON.stringify(payload)))
  } catch {
    return null
  }
}

/** 解码剪贴板里的富文本结构，并刷新所有节点 ID、展开折叠节点 */
export function decodeOutlineClipboardSlice(raw: string): OutlineSliceJson | null {
  if (!raw) return null
  try {
    const text = new TextDecoder().decode(base64ToBytes(raw.trim()))
    const parsed = JSON.parse(text)
    if (!parsed || parsed.format !== OUTLINE_CLIPBOARD_FORMAT || parsed.version !== OUTLINE_CLIPBOARD_VERSION) return null
    return normalizeSliceJson(parsed.slice)
  } catch {
    return null
  }
}

/** 用于普通 HTML 粘贴路径：刷新节点 ID 并展开折叠节点，保留其余全部格式 */
export function prepareOutlineSliceForPaste(sliceJson: unknown): OutlineSliceJson | null {
  return normalizeSliceJson(sliceJson)
}
