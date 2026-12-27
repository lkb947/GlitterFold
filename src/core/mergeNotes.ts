import type { PMDoc, PMNode } from '../shared/types'
import {
  cloneOutlineNodes,
  createEmptyDoc,
  isMeaningfulOutlineNode,
  isOutlineNode,
  makeTextOutline
} from '../shared/outline'

export interface MergeNoteSource {
  title: string
  content: PMDoc
}

export function defaultMergedNoteTitle(titles: string[]): string {
  const clean = titles.map((title) => String(title ?? '').trim() || '未命名文档')
  if (!clean.length) return '合并笔记'
  const raw = clean.length <= 2 ? clean.join(' + ') : `${clean[0]} 等 ${clean.length} 篇`
  return raw.slice(0, 200) || '合并笔记'
}

/**
 * 把多篇笔记合并成一份新文档：每篇笔记的标题作为一个顶层分组节点，
 * 原有节点树、行内样式、待办、备注、代码块、图片与表格全部原样保留。
 */
export function mergeNoteContents(sources: MergeNoteSource[]): PMDoc {
  const sections: PMNode[] = []
  for (const source of sources) {
    const roots = (source.content?.content ?? []).filter((node) => isOutlineNode(node) && isMeaningfulOutlineNode(node))
    const children = cloneOutlineNodes(roots, { freshIds: true, unfold: true })
    const title = String(source.title ?? '').trim() || '未命名文档'
    sections.push(makeTextOutline(title, {}, children))
  }
  return sections.length ? { type: 'doc', content: sections } : createEmptyDoc()
}
