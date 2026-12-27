import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import AdmZip from 'adm-zip'
import {
  closeDatabase,
  createDiary,
  createDocument,
  createFolder,
  findEdiaryDoc,
  getBootstrap,
  getDatabase,
  getDocument,
  initDatabase,
  insertDocument,
  updateDocumentMeta
} from '../src/main/db'
import { createBackupZip, restoreBackupZip } from '../src/main/exporters'

const root = join(process.cwd(), 'tests', '.tmp-unit-diary-db')
const dataDir = join(root, 'data')
const backupDir = join(root, 'backups')

beforeAll(async () => {
  rmSync(root, { recursive: true, force: true })
  mkdirSync(dataDir, { recursive: true })
  mkdirSync(backupDir, { recursive: true })
  await initDatabase(dataDir)
})

afterAll(() => {
  closeDatabase()
  rmSync(root, { recursive: true, force: true })
})

describe('diary data model', () => {
  it('creates diary docs, normalizes tags and validates dates', async () => {
    const diary = await createDiary('2025-01-01')
    expect(diary.kind).toBe('diary')
    expect(diary.diaryDate).toBe('2025-01-01')
    expect(diary.folderId).toBeNull()
    expect(diary.title).toBe('2025-01-01')

    const note = await createDocument(null, '普通笔记')
    expect(note.kind).toBe('note')
    expect(note.diaryDate).toBeNull()

    await updateDocumentMeta(diary.id, {
      tags: [' #生活 ', '生活', '', '旅行', '旅行'],
      diaryDate: '2025-01-02',
      diaryGroup: ' 随笔 '
    })
    const updated = (await getDocument(diary.id, false))!
    expect(updated.tags).toEqual(['生活', '旅行'])
    expect(updated.diaryDate).toBe('2025-01-02')
    expect(updated.diaryGroup).toBe('随笔')

    await expect(updateDocumentMeta(diary.id, { diaryDate: '2025-02-30' })).rejects.toThrow(/日期/)
    await expect(updateDocumentMeta(diary.id, { diaryDate: '2025/02/03' })).rejects.toThrow(/日期/)

    const folder = await createFolder(null, '文件夹')
    await expect(updateDocumentMeta(diary.id, { folderId: folder.id })).rejects.toThrow(/日记不能移动/)
    await expect(createDiary('bad-date')).rejects.toThrow(/日期/)
  })

  it('enforces unique eDiary ids and finds docs by key', async () => {
    const folder = await createFolder(null, '导入')
    const imported = await insertDocument({
      folderId: folder.id,
      title: '导入日记',
      kind: 'diary',
      diaryDate: '2024-02-03',
      diaryGroup: '工作',
      tags: ['标签'],
      source: 'ediary',
      ediaryId: 'guid:entry1'
    })
    expect(imported.folderId).toBeNull()
    expect((await findEdiaryDoc('guid:entry1'))?.id).toBe(imported.id)
    await expect(
      insertDocument({ folderId: null, title: '重复', source: 'ediary', ediaryId: 'guid:entry1' })
    ).rejects.toThrow()
  })

  it('round-trips diary fields and tags through backup v2 and clears stale import jobs', async () => {
    getDatabase()
      .prepare(
        `INSERT INTO import_jobs(id, provider, status, target_folder_name, total, processed, succeeded, skipped, failed, created_at, updated_at)
         VALUES ('job_test', 'mubu', 'completed', 'x', 1, 1, 1, 0, 0, 1, 1)`
      )
      .run()
    const zipPath = join(root, 'backup.zip')
    await createBackupZip(zipPath, '2.0.0')
    const manifest = JSON.parse(new AdmZip(zipPath).readAsText('manifest.json'))
    expect(manifest.format).toBe('glitterfold-backup')
    expect(manifest.version).toBe(2)

    const extra = await createDocument(null, '备份后新增')
    await restoreBackupZip(zipPath, backupDir, '2.0.0')

    const after = await getBootstrap({ backupDir, lastBackupAt: null, appVersion: 'test' })
    expect(after.documents.some((d) => d.id === extra.id)).toBe(false)
    const restored = after.documents.find((d) => d.kind === 'diary' && d.diaryDate === '2024-02-03')
    expect(restored?.tags).toEqual(['标签'])
    expect(restored?.diaryGroup).toBe('工作')
    expect(restored?.ediaryId).toBe('guid:entry1')
    const restored2 = after.documents.find((d) => d.kind === 'diary' && d.diaryDate === '2025-01-02')
    expect(restored2?.tags).toEqual(['生活', '旅行'])
    const jobCount = getDatabase().prepare('SELECT COUNT(*) AS c FROM import_jobs').get() as any
    expect(Number(jobCount.c)).toBe(0)
  })

  it('rejects old backup versions, invalid folder refs and duplicate eDiary ids', async () => {
    const oldZip = new AdmZip()
    oldZip.addFile(
      'manifest.json',
      Buffer.from(
        JSON.stringify({ format: 'glitterfold-backup', version: 1, tables: { folders: [], documents: [], assets: [] } })
      )
    )
    const oldPath = join(root, 'old.zip')
    oldZip.writeZip(oldPath)
    await expect(restoreBackupZip(oldPath, backupDir, '2.0.0')).rejects.toThrow(/有效的拾光折备份/)

    const now = Date.now()
    const docRow = (id: string, ediaryId: string) => ({
      id,
      folder_id: null,
      title: 't',
      content_json: JSON.stringify({ type: 'doc', content: [] }),
      favorite: 0,
      created_at: now,
      updated_at: now,
      deleted_at: null,
      trash_root_id: null,
      last_opened_at: null,
      source: 'ediary',
      mubu_doc_id: null,
      mubu_version: null,
      imported_at: null,
      node_count: 0,
      kind: 'note',
      diary_date: null,
      diary_group: null,
      tags_json: '[]',
      ediary_id: ediaryId
    })

    const dupZip = new AdmZip()
    dupZip.addFile(
      'manifest.json',
      Buffer.from(
        JSON.stringify({
          format: 'glitterfold-backup',
          version: 2,
          tables: { folders: [], documents: [docRow('d1', 'same-key'), docRow('d2', 'same-key')], assets: [] }
        })
      )
    )
    const dupPath = join(root, 'dup.zip')
    dupZip.writeZip(dupPath)
    await expect(restoreBackupZip(dupPath, backupDir, '2.0.0')).rejects.toThrow(/重复的 eDiary/)

    const badFolderZip = new AdmZip()
    badFolderZip.addFile(
      'manifest.json',
      Buffer.from(
        JSON.stringify({
          format: 'glitterfold-backup',
          version: 2,
          tables: { folders: [], documents: [{ ...docRow('d3', ''), ediary_id: null, folder_id: 'missing-folder' }], assets: [] }
        })
      )
    )
    const badFolderPath = join(root, 'bad-folder.zip')
    badFolderZip.writeZip(badFolderPath)
    await expect(restoreBackupZip(badFolderPath, backupDir, '2.0.0')).rejects.toThrow(/文件夹引用无效/)
  })
})
