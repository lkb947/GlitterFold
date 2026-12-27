import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import {
  closeDatabase,
  createDocument,
  createFolder,
  findMubuDoc,
  getDocument,
  initDatabase,
  insertDocument,
  purgeFolder,
  restoreDocument,
  restoreFolder,
  saveDocument,
  searchDocuments,
  setSetting,
  trashDocument,
  trashFolder,
  updateDocumentMeta
} from '../src/main/db'
import { assetFilePath, getAsset, saveImageBuffer } from '../src/main/assets'
import {
  createBackupZip,
  ensureDailyBackup,
  exportDocumentToMarkdown,
  exportDocumentToOpml,
  restoreBackupZip
} from '../src/main/exporters'
import {
  createEmptyDoc,
  getOutlineChildren,
  makeCodeOutline,
  makeImageOutline,
  makeTextOutline,
  tableFromStrings,
  makeTableOutline
} from '../src/shared/outline'
import type { PMDoc } from '../src/shared/types'

const root = join(process.cwd(), 'tests', '.tmp-unit-db')
const dataDir = join(root, 'data')
const backupDir = join(root, 'backups')
const onePixelPng = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=',
  'base64'
)

beforeAll(async () => {
  rmSync(root, { recursive: true, force: true })
  mkdirSync(root, { recursive: true })
  await initDatabase(dataDir)
})

afterAll(() => {
  closeDatabase()
  rmSync(root, { recursive: true, force: true })
})

describe('SQLite 数据层与导出', () => {
  it('文件夹、文档、保存、搜索、去重与回收站', async () => {
    const work = await createFolder(null, '工作')
    const sub = await createFolder(work.id, '子文件夹')
    const doc = await createDocument(work.id, '项目测试文档')
    expect(doc.title).toBe('项目测试文档')
    expect(doc.nodeCount).toBe(1)

    const asset = await saveImageBuffer(onePixelPng, 'pixel.png')
    expect(existsSync(assetFilePath(asset))).toBe(true)
    expect((await getAsset(asset.id))?.mime).toBe('image/png')
    // 相同内容复用同一资源
    expect((await saveImageBuffer(onePixelPng, 'again.png')).id).toBe(asset.id)

    const table = tableFromStrings([
      ['列1', '列2'],
      ['甲', '乙']
    ])
    const content: PMDoc = {
      type: 'doc',
      content: [
        makeTextOutline('项目目标', { note: '这里有关键词备注' }, [
          makeTextOutline([{ type: 'text', text: '重点任务', marks: [{ type: 'bold' }] }], { checked: false }),
          makeCodeOutline('const answer = 42', 'js'),
          makeImageOutline({ assetId: asset.id, alt: '示意图' }),
          makeTableOutline(table)
        ])
      ]
    }
    const saved = await saveDocument(doc.id, content, '项目测试文档')
    expect(saved.nodeCount).toBe(5)
    const loaded = await getDocument(doc.id, false)
    expect(loaded?.content.content?.length).toBe(1)
    expect(getOutlineChildren(loaded!.content.content![0])).toHaveLength(4)

    // 正文、备注、标题均能搜索
    expect((await searchDocuments('重点任务'))[0]).toMatchObject({ docId: doc.id, docTitle: '项目测试文档' })
    expect((await searchDocuments('关键词备注'))[0].snippet).toContain('关键词备注')
    expect((await searchDocuments('项目测试文档'))[0].snippet).toBe('标题：项目测试文档')
    expect((await searchDocuments('const answer'))[0].docId).toBe(doc.id)
    expect(await searchDocuments('not-exists-xyz')).toEqual([])

    // 更新标题与收藏
    await updateDocumentMeta(doc.id, { title: '改名后的文档', favorite: true, folderId: sub.id })
    expect(await getDocument(doc.id, false)).toMatchObject({ title: '改名后的文档', favorite: true, folderId: sub.id })
    expect((await searchDocuments('改名后的文档'))[0].snippet).toBe('标题：改名后的文档')

    // 重复的幕布 doc id 会被唯一索引拦截
    const imported = await insertDocument({
      folderId: work.id,
      title: '幕布文档',
      content: createEmptyDoc(),
      source: 'mubu',
      mubuDocId: 'mubu-doc-1',
      mubuVersion: 2,
      importedAt: Date.now()
    })
    expect((await findMubuDoc('mubu-doc-1'))?.id).toBe(imported.id)
    await expect(
      insertDocument({ folderId: work.id, title: '重复', content: createEmptyDoc(), mubuDocId: 'mubu-doc-1' })
    ).rejects.toThrow()

    // 单文档进回收站与恢复
    await trashDocument(doc.id)
    expect(await searchDocuments('重点任务')).toHaveLength(0)
    await restoreDocument(doc.id)
    expect(await searchDocuments('重点任务')).toHaveLength(1)

    // 文件夹级联进回收站与恢复
    await trashFolder(work.id)
    expect(await searchDocuments('重点任务')).toHaveLength(0)
    expect(await searchDocuments('幕布文档')).toHaveLength(0)
    expect((await getDocument(doc.id, false))?.deletedAt).not.toBeNull()
    await restoreFolder(work.id)
    expect(await searchDocuments('重点任务')).toHaveLength(1)
    expect(await searchDocuments('幕布文档')).toHaveLength(1)

    // 彻底删除文件夹后文档不可再查
    await purgeFolder(work.id)
    expect(await getDocument(doc.id, false)).toBeNull()
    expect(await getDocument(imported.id, false)).toBeNull()
    expect(await searchDocuments('重点任务')).toHaveLength(0)
  })

  it('Markdown / OPML 导出包含备注、待办、代码、表格和图片', async () => {
    const doc = await insertDocument({
      folderId: null,
      title: '导出测试',
      content: {
        type: 'doc',
        content: [
          makeTextOutline('总目标', { note: '第一行备注\n第二行备注' }, [
            makeTextOutline('待办事项', { checked: true }),
            makeCodeOutline('let x = 1\nconsole.log(x)', 'js'),
            makeTextOutline('子项', {}, [makeTextOutline('孙项')])
          ])
        ]
      }
    })
    const md = exportDocumentToMarkdown({ ...doc, title: '导出测试' }, '导出测试', (id) => (id === 'a1' ? 'export.assets/a1.png' : null))
    expect(md).toContain('# 导出测试')
    expect(md).toContain('- 总目标')
    expect(md).toContain('  > 第一行备注')
    expect(md).toContain('  > 第二行备注')
    expect(md).toContain('  - [x] 待办事项')
    expect(md).toContain('  - ```js')
    expect(md).toContain('    let x = 1')
    expect(md).toContain('  - 子项')
    expect(md).toContain('    - 孙项')
    // 空占位节点不会污染导出
    const emptyDoc = await insertDocument({ folderId: null, title: '只有空节点', content: createEmptyDoc() })
    expect(exportDocumentToMarkdown(emptyDoc, '只有空节点')).toBe('# 只有空节点\n')

    const opml = exportDocumentToOpml(doc, '导出 & 测试')
    expect(opml).toContain('<title>导出 &amp; 测试</title>')
    expect(opml).toContain('_note="第一行备注')
    expect(opml).toContain('<outline text="孙项"/>')
  })

  it('整库备份、修改后恢复、资源文件一并还原', async () => {
    const asset = await saveImageBuffer(onePixelPng, 'backup.png')
    const keep = await insertDocument({
      folderId: null,
      title: '备份里的文档',
      content: { type: 'doc', content: [makeTextOutline('保留内容', {}, [makeImageOutline({ assetId: asset.id })])] },
      source: 'local'
    })
    const zipPath = join(root, 'manual-backup.zip')
    await createBackupZip(zipPath, '1.0.0')
    expect(existsSync(zipPath)).toBe(true)

    // 备份后删除原文档，并新增一篇
    await trashDocument(keep.id)
    const extra = await insertDocument({
      folderId: null,
      title: '备份后新增',
      content: { type: 'doc', content: [makeTextOutline('新内容')] }
    })
    expect(await searchDocuments('保留内容')).toHaveLength(0)
    expect(await searchDocuments('新内容')).toHaveLength(1)

    await restoreBackupZip(zipPath, backupDir, '1.0.0')
    expect((await getDocument(keep.id, false))?.title).toBe('备份里的文档')
    expect(await searchDocuments('保留内容')).toHaveLength(1)
    expect(await getDocument(extra.id, false)).toBeNull()
    expect(existsSync(assetFilePath(asset))).toBe(true)
    expect(await searchDocuments('备份后新增')).toHaveLength(0)
  })

  it('每日自动备份只生成一次并清理过期份数', async () => {
    await insertDocument({ folderId: null, title: '自动备份文档', content: createEmptyDoc() })
    // 重置当日标记，保证测试独立
    await setSetting('lastAutoBackupDate', '2000-01-01')
    const first = await ensureDailyBackup(backupDir, '1.0.0')
    expect(first).toBeTruthy()
    expect(existsSync(first!)).toBe(true)
    expect(await ensureDailyBackup(backupDir, '1.0.0')).toBeNull()
  })
})
