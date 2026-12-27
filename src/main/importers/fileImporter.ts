import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { FileImportReport, PMDoc } from '../../shared/types'
import { createFolder, getDatabase, insertDocument } from '../db'
import { getImportJob } from './mubuImporter'
import { parseMarkdownDocument, parseOpmlDocument } from '../../core/docImport'

export { markdownInlineToPM, parseMarkdownDocument, parseOpmlDocument } from '../../core/docImport'

export function uniqueRootFolderName(base = '文件导入'): string {
  const clean = (base || '文件导入').trim() || '文件导入'
  const existing = new Set(
    (getDatabase().prepare('SELECT name FROM folders WHERE parent_id IS NULL AND deleted_at IS NULL').all() as any[]).map(
      (r) => String(r.name)
    )
  )
  if (!existing.has(clean)) return clean
  for (let i = 2; i < 1000; i += 1) {
    const candidate = `${clean} (${i})`
    if (!existing.has(candidate)) return candidate
  }
  return `${clean} ${Date.now()}`
}

export async function importExportFiles(filePaths: string[]): Promise<FileImportReport | null> {
  const valid = filePaths.filter((p) => /\.(opml|md|markdown)$/i.test(p))
  if (!valid.length) throw new Error('请选择 .opml 或 .md 文件')
  const d = getDatabase()
  const targetRoot = await createFolder(null, uniqueRootFolderName('幕布导入'))
  const jobId = `job_${randomUUID().replace(/-/g, '').slice(0, 16)}`
  const now = Date.now()
  d.prepare(
    `INSERT INTO import_jobs(id, provider, status, target_folder_id, target_folder_name, total, processed, succeeded, skipped, failed, options_json, created_at, updated_at, finished_at)
     VALUES (?, 'files', 'completed', ?, ?, ?, 0, 0, 0, 0, ?, ?, ?, ?)`
  ).run(jobId, targetRoot.id, targetRoot.name, valid.length, JSON.stringify({}), now, now, now)

  const insertItem = d.prepare(
    `INSERT INTO import_items(id, job_id, kind, source_id, source_name, target_folder_id, status, warnings_json, sort_order)
     VALUES (?, ?, 'doc', ?, ?, ?, ?, ?, ?)`
  )
  let firstDocId: string | null = null
  let succeeded = 0
  let failed = 0
  for (let index = 0; index < valid.length; index += 1) {
    const filePath = valid[index]
    const itemId = `ii_${randomUUID().replace(/-/g, '').slice(0, 16)}`
    const fileName = basename(filePath)
    const fallbackTitle = fileName.replace(/\.(opml|md|markdown)$/i, '')
    try {
      const source = readFileSync(filePath, 'utf8')
      let parsed: { title: string; content: PMDoc; warnings: string[] }
      if (/\.opml$/i.test(filePath)) parsed = parseOpmlDocument(source, fallbackTitle)
      else parsed = parseMarkdownDocument(source, fallbackTitle)
      const doc = await insertDocument({
        folderId: targetRoot.id,
        title: parsed.title || fallbackTitle,
        content: parsed.content,
        source: 'file',
        importedAt: now
      })
      if (!firstDocId) firstDocId = doc.id
      succeeded += 1
      insertItem.run(itemId, jobId, fileName, fileName, targetRoot.id, 'done', JSON.stringify(parsed.warnings.slice(0, 50)), index)
      d.prepare('UPDATE import_items SET local_doc_id = ? WHERE id = ?').run(doc.id, itemId)
    } catch (err) {
      failed += 1
      const message = (err instanceof Error ? err.message : String(err)).slice(0, 300)
      insertItem.run(itemId, jobId, fileName, fileName, targetRoot.id, 'failed', '[]', index)
      d.prepare('UPDATE import_items SET error = ? WHERE id = ?').run(message, itemId)
    }
  }
  d.prepare('UPDATE import_jobs SET total = ?, processed = ?, succeeded = ?, failed = ?, updated_at = ? WHERE id = ?').run(
    valid.length,
    valid.length,
    succeeded,
    failed,
    Date.now(),
    jobId
  )
  const job = getImportJob(jobId)
  if (!job) return null
  return { job, firstDocId }
}
