import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { PMDoc, PMNode } from '../src/shared/types'
import {
  countOutlineNodes,
  createEmptyDoc,
  getOutlineBody,
  getOutlineChildren,
  makeCodeOutline,
  makeImageOutline,
  makeQuoteOutline,
  makeTableOutline,
  makeTextOutline,
  plainTextFromInline,
  tableFromStrings
} from '../src/shared/outline'
import { defaultMergedNoteTitle, mergeNoteContents } from '../src/core/mergeNotes'
import {
  decodeOutlineClipboardSlice,
  encodeOutlineClipboardSlice,
  prepareOutlineSliceForPaste
} from '../src/core/outlineClipboard'
import {
  closeDatabase,
  createFolder,
  getDocument,
  initDatabase,
  insertDocument,
  mergeDocuments,
  searchDocuments
} from '../src/main/db'

const richInline: PMNode[] = [
  { type: 'text', text: '加粗', marks: [{ type: 'bold' }] },
  { type: 'text', text: '斜体', marks: [{ type: 'italic' }] },
  { type: 'text', text: '下划线', marks: [{ type: 'underline' }] },
  { type: 'text', text: '删除', marks: [{ type: 'strike' }] },
  { type: 'text', text: '行内代码', marks: [{ type: 'code' }] },
  { type: 'text', text: '彩色文字', marks: [{ type: 'textStyle', attrs: { color: '#c92a2a' } }] },
  { type: 'text', text: '高亮文字', marks: [{ type: 'highlight', attrs: { color: '#fff3a3' } }] },
  {
    type: 'text',
    text: '链接文字',
    marks: [
      { type: 'link', attrs: { href: 'https://example.com/a', target: '_blank', rel: 'noopener noreferrer nofollow' } }
    ]
  },
  { type: 'hardBreak' },
  {
    type: 'text',
    text: '多标记',
    marks: [{ type: 'bold' }, { type: 'italic' }, { type: 'textStyle', attrs: { color: '#1864ab' } }]
  }
]

function buildDocA(): PMDoc {
  const table = tableFromStrings(
    [
      ['列1', '列2'],
      ['甲', '乙']
    ],
    true
  )
  return {
    type: 'doc',
    content: [
      makeTextOutline(richInline, { note: '第一行备注\n第二行备注', folded: true, checked: false }, [
        makeTextOutline('已完成子项', { checked: true }),
        makeQuoteOutline('引用内容'),
        makeCodeOutline('const x: number = 1\nexport default x', 'typescript'),
        makeImageOutline({ assetId: 'a_img1', alt: '示意图', caption: '图注', width: 320, height: 200 }),
        makeImageOutline({ src: 'https://example.com/pic.png', alt: '外链', caption: '外链图' }),
        makeTableOutline(table)
      ]),
      makeTextOutline('', {}, [makeTextOutline('空节点下的子项')]),
      {
        type: 'outlineNode',
        attrs: { id: 'empty_leaf', note: '', folded: false, checked: null, kind: 'text', mubuId: null },
        content: [{ type: 'outlineBody' }]
      }
    ]
  }
}

function buildDocB(): PMDoc {
  return {
    type: 'doc',
    content: [
      makeTextOutline('另一篇的根节点', { note: 'B 的备注' }, [
        makeTextOutline('B 的子节点', { checked: false }, [makeTextOutline('B 的孙节点')])
      ])
    ]
  }
}

function stripOutlineIds(node: PMNode): PMNode {
  const copy: PMNode = JSON.parse(JSON.stringify(node))
  const walk = (n: PMNode): void => {
    if (n.type === 'outlineNode' && n.attrs) {
      delete n.attrs.id
      delete n.attrs.folded
    }
    for (const child of n.content ?? []) walk(child)
  }
  walk(copy)
  return copy
}

function collectOutlineIds(doc: PMDoc): string[] {
  const ids: string[] = []
  const walk = (nodes: PMNode[] | undefined): void => {
    for (const node of nodes ?? []) {
      if (node.type === 'outlineNode' && node.attrs?.id) ids.push(String(node.attrs.id))
      walk(node.content)
    }
  }
  walk(doc.content)
  return ids
}

describe('mergeNoteContents', () => {
  it('merges notes into titled sections while preserving all formatting and structure', () => {
    const docA = buildDocA()
    const docB = buildDocB()
    const originalIds = new Set([...collectOutlineIds(docA), ...collectOutlineIds(docB)])
    const merged = mergeNoteContents([
      { title: '笔记 A', content: docA },
      { title: '笔记 B', content: docB }
    ])
    expect(merged.type).toBe('doc')
    expect(merged.content).toHaveLength(2)

    const sectionA = merged.content![0]
    const sectionB = merged.content![1]
    expect(sectionA.type).toBe('outlineNode')
    expect(sectionB.type).toBe('outlineNode')
    expect(plainTextFromInline(getOutlineBody(sectionA)?.content)).toBe('笔记 A')
    expect(plainTextFromInline(getOutlineBody(sectionB)?.content)).toBe('笔记 B')

    // 空占位节点会被过滤，其余根节点原样保留为分组标题的子节点
    const childrenA = getOutlineChildren(sectionA)
    expect(childrenA).toHaveLength(2)
    expect(stripOutlineIds(childrenA[0])).toEqual(stripOutlineIds(docA.content![0]))
    expect(stripOutlineIds(childrenA[1])).toEqual(stripOutlineIds(docA.content![1]))

    // 行内标记、备注、待办、引用、代码块语言、图片、表格全部原样保留
    const first = childrenA[0]
    expect(first.attrs?.note).toBe('第一行备注\n第二行备注')
    expect(first.attrs?.checked).toBe(false)
    expect(first.attrs?.folded).toBe(false)
    expect(getOutlineBody(first)?.content).toEqual(richInline)
    const firstChildren = getOutlineChildren(first)
    expect(firstChildren.map((n) => n.attrs?.kind)).toEqual(['text', 'quote', 'code', 'image', 'image', 'table'])
    expect(firstChildren[0].attrs?.checked).toBe(true)
    expect(firstChildren[2].content?.[0]?.attrs?.language).toBe('typescript')
    expect(firstChildren[2].content?.[0]?.content?.[0]?.text).toBe('const x: number = 1\nexport default x')
    expect(firstChildren[3].content?.[0]?.attrs).toMatchObject({
      assetId: 'a_img1',
      alt: '示意图',
      caption: '图注',
      width: 320,
      height: 200
    })
    expect(firstChildren[4].content?.[0]?.attrs).toMatchObject({
      src: 'https://example.com/pic.png',
      alt: '外链',
      caption: '外链图'
    })
    const originalTable = getOutlineChildren(docA.content![0]).find((n) => n.attrs?.kind === 'table')?.content?.[0]
    expect(firstChildren[5].content?.[0]).toEqual(originalTable)
    expect(JSON.stringify(firstChildren[5].content?.[0])).toContain('"tableHeader"')

    const childrenB = getOutlineChildren(sectionB)
    expect(childrenB).toHaveLength(1)
    expect(stripOutlineIds(childrenB[0])).toEqual(stripOutlineIds(docB.content![0]))
    expect(getOutlineChildren(childrenB[0])[0].attrs?.checked).toBe(false)

    // 所有节点 ID 均为全新的且互不重复
    const mergedIds = collectOutlineIds(merged)
    expect(new Set(mergedIds).size).toBe(mergedIds.length)
    expect(mergedIds.some((id) => originalIds.has(id))).toBe(false)
    expect(countOutlineNodes(merged)).toBe(countOutlineNodes(docA) - 1 + 1 + countOutlineNodes(docB) + 1)
  })

  it('handles empty notes and default merged titles', () => {
    const merged = mergeNoteContents([
      { title: '空笔记', content: createEmptyDoc() },
      { title: '', content: buildDocB() }
    ])
    expect(merged.content).toHaveLength(2)
    expect(getOutlineChildren(merged.content![0])).toHaveLength(0)
    expect(plainTextFromInline(getOutlineBody(merged.content![1])?.content)).toBe('未命名文档')

    expect(defaultMergedNoteTitle([])).toBe('合并笔记')
    expect(defaultMergedNoteTitle(['A'])).toBe('A')
    expect(defaultMergedNoteTitle(['A', 'B'])).toBe('A + B')
    expect(defaultMergedNoteTitle(['A', 'B', 'C'])).toBe('A 等 3 篇')
    expect(defaultMergedNoteTitle(['   ', 'B'])).toBe('未命名文档 + B')
  })
})

describe('outlineClipboard', () => {
  it('encodes and decodes slices losslessly with fresh unique node ids', () => {
    const doc = buildDocA()
    const root = doc.content![0]
    const originalIds = new Set(collectOutlineIds(doc))
    const sliceJson = { content: [root], openStart: 2, openEnd: 2 }
    const encoded = encodeOutlineClipboardSlice(sliceJson)
    expect(encoded).toBeTruthy()
    expect(encoded).not.toContain('加粗')

    const decoded = decodeOutlineClipboardSlice(encoded!)
    expect(decoded).not.toBeNull()
    expect(decoded?.openStart).toBe(2)
    expect(decoded?.openEnd).toBe(2)
    expect(decoded?.content).toHaveLength(1)
    const cloned = decoded!.content[0]
    expect(cloned.attrs?.folded).toBe(false)
    expect(cloned.attrs?.note).toBe('第一行备注\n第二行备注')
    expect(cloned.attrs?.checked).toBe(false)
    expect(stripOutlineIds(cloned)).toEqual(stripOutlineIds(root))
    expect(getOutlineBody(cloned)?.content).toEqual(richInline)
    const clonedIds = collectOutlineIds({ type: 'doc', content: [cloned] })
    expect(new Set(clonedIds).size).toBe(clonedIds.length)
    expect(clonedIds.some((id) => originalIds.has(id))).toBe(false)
  })

  it('clamps open depth and rejects invalid payloads', () => {
    const prepared = prepareOutlineSliceForPaste({
      content: [makeTextOutline('内容')],
      openStart: 99,
      openEnd: 99
    })
    expect(prepared?.openStart).toBe(2)
    expect(prepared?.openEnd).toBe(2)

    expect(decodeOutlineClipboardSlice('')).toBeNull()
    expect(decodeOutlineClipboardSlice('%%%not-base64%%%')).toBeNull()
    expect(decodeOutlineClipboardSlice(btoa('{"format":"other","version":1,"slice":{"content":[]}}'))).toBeNull()
    expect(encodeOutlineClipboardSlice({ content: [] })).toBeNull()
    expect(prepareOutlineSliceForPaste({ content: [] })).toBeNull()
    expect(prepareOutlineSliceForPaste(null)).toBeNull()
  })
})

describe('mergeDocuments repository flow', () => {
  const root = join(process.cwd(), 'tests', '.tmp-unit-merge')

  beforeAll(async () => {
    rmSync(root, { recursive: true, force: true })
    mkdirSync(root, { recursive: true })
    await initDatabase(join(root, 'data'))
  })

  afterAll(() => {
    closeDatabase()
    rmSync(root, { recursive: true, force: true })
  })

  it('creates a new merged note C, merges tags, keeps originals and supports trashSources', async () => {
    const folder = await createFolder(null, '合集')
    const a = await insertDocument({ folderId: folder.id, title: '笔记 A', content: buildDocA(), tags: ['工作', '计划'] })
    const b = await insertDocument({ folderId: null, title: '笔记 B', content: buildDocB(), tags: ['计划', '生活'] })

    const merged = await mergeDocuments({ documentIds: [a.id, b.id] })
    expect(merged.id).not.toBe(a.id)
    expect(merged.id).not.toBe(b.id)
    expect(merged.title).toBe('笔记 A + 笔记 B')
    expect(merged.folderId).toBe(folder.id)
    expect(merged.kind).toBe('note')
    expect(merged.tags).toEqual(['工作', '计划', '生活'])
    expect(merged.nodeCount).toBe(countOutlineNodes(merged.content))
    expect(merged.content.content?.map((n) => plainTextFromInline(getOutlineBody(n)?.content))).toEqual(['笔记 A', '笔记 B'])
    expect(JSON.stringify(merged.content)).toContain('"type":"highlight"')
    expect(JSON.stringify(merged.content)).toContain('"color":"#c92a2a"')
    expect(JSON.stringify(merged.content)).toContain('"language":"typescript"')

    const hits = await searchDocuments('加粗')
    expect(hits.some((h) => h.docId === merged.id && h.docTitle === merged.title)).toBe(true)
    expect((await getDocument(a.id, false))?.deletedAt).toBeNull()
    expect((await getDocument(b.id, false))?.deletedAt).toBeNull()

    const mergedAgain = await mergeDocuments({
      documentIds: [b.id, a.id],
      title: '自定义合集',
      folderId: null,
      trashSources: true
    })
    expect(mergedAgain.title).toBe('自定义合集')
    expect(mergedAgain.folderId).toBeNull()
    expect(mergedAgain.content.content?.map((n) => plainTextFromInline(getOutlineBody(n)?.content))).toEqual([
      '笔记 B',
      '笔记 A'
    ])
    expect((await getDocument(a.id, false))?.deletedAt).not.toBeNull()
    expect((await getDocument(b.id, false))?.deletedAt).not.toBeNull()
    expect((await getDocument(mergedAgain.id, false))?.deletedAt).toBeNull()
    const hitsAfter = await searchDocuments('加粗')
    expect(hitsAfter.some((h) => h.docId === a.id || h.docId === b.id)).toBe(false)
    expect(hitsAfter.some((h) => h.docId === mergedAgain.id)).toBe(true)

    await expect(mergeDocuments({ documentIds: [a.id] })).rejects.toThrow('请至少选择两篇笔记进行合并')
    await expect(mergeDocuments({ documentIds: [a.id, 'not-exist'] })).rejects.toThrow('要合并的笔记不存在或已被删除')
    await expect(mergeDocuments({ documentIds: [merged.id, mergedAgain.id], folderId: 'missing' })).rejects.toThrow(
      '目标文件夹不存在'
    )

    const mergedEmpty = await mergeDocuments({ documentIds: [merged.id, mergedAgain.id] })
    expect(mergedEmpty.title).toBe('笔记 A + 笔记 B + 自定义合集')
    expect(getOutlineChildren(mergedEmpty.content.content![0]).length).toBeGreaterThan(0)
  })
})
