import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, extname, join, relative } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { FileImportReport, PMDoc } from '../../shared/types'
import { createFolder, getDatabase, insertDocument } from '../db'
import { saveImageBufferRaw, saveImageFileRaw } from '../assets'
import { uniqueRootFolderName } from './fileImporter'
import { getImportJob } from './mubuImporter'
import {
  decodeTextBuffer,
  extractRtfText,
  parseHtmlToOutline,
  parseMarkdownLoose,
  parseNameDate,
  parsePlainTextToOutline,
  stripLeadingOutlineTitle,
  type ImageResolver
} from './richTextParsers'

const SUPPORTED_EXT = new Set(['.md', '.markdown', '.html', '.htm', '.txt', '.rtf'])
const ASSET_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.zip', '.json'])

interface ExportEntry {
  filePath: string
  folderPath: string[]
  supported: boolean
}

function walkExportFolder(rootDir: string): ExportEntry[] {
  const out: ExportEntry[] = []
  const walk = (dir: string, rel: string[]): void => {
    let names: string[] = []
    try {
      names = readdirSync(dir).sort((a, b) => a.localeCompare(b, 'zh-CN'))
    } catch {
      return
    }
    for (const name of names) {
      if (name.startsWith('.')) continue
      const abs = join(dir, name)
      let st
      try {
        st = statSync(abs)
      } catch {
        continue
      }
      if (st.isDirectory()) {
        walk(abs, [...rel, name])
        continue
      }
      if (!st.isFile()) continue
      const ext = extname(name).toLowerCase()
      if (SUPPORTED_EXT.has(ext)) out.push({ filePath: abs, folderPath: rel, supported: true })
      else if (!ASSET_EXT.has(ext)) out.push({ filePath: abs, folderPath: rel, supported: false })
    }
  }
  walk(rootDir, [])
  return out
}

function buildImageResolver(fileDir: string, warnings: string[]): ImageResolver {
  return (src) => {
    const raw = String(src ?? '').trim()
    if (!raw) return null
    if (/^https?:\/\//i.test(raw)) return { src: raw }
    if (/^data:image\//i.test(raw)) {
      try {
        const m = /^data:([^;]+);base64,(.*)$/i.exec(raw)
        if (!m) return null
        const rec = saveImageBufferRaw(Buffer.from(m[2], 'base64'), 'embedded-image')
        return { assetId: rec.id }
      } catch {
        warnings.push('内嵌图片无法解析，已忽略')
        return null
      }
    }
    if (/^(asset|file):/i.test(raw)) return null
    let clean = raw.split(/[?#]/)[0]
    try {
      clean = decodeURIComponent(clean)
    } catch {
      // keep raw path
    }
    const abs = join(fileDir, clean)
    try {
      if (existsSync(abs) && statSync(abs).isFile()) {
        const rec = saveImageFileRaw(abs)
        return { assetId: rec.id }
      }
    } catch {
      // fall through to warning
    }
    warnings.push(`未找到本地图片：${raw}`)
    return null
  }
}

interface ParsedExportFile {
  title: string
  kind: 'note' | 'diary'
  diaryDate: string | null
  diaryGroup: string | null
  content: PMDoc
  warnings: string[]
}

function parseExportFile(filePath: string, folderPath: string[]): ParsedExportFile {
  const warnings: string[] = []
  const ext = extname(filePath).toLowerCase()
  const baseTitle = basename(filePath, extname(filePath))
  const fileDir = dirname(filePath)
  const imageResolver = buildImageResolver(fileDir, warnings)
  let content: PMDoc
  let headingCandidate: string | null = null
  if (ext === '.md' || ext === '.markdown') {
    const text = decodeTextBuffer(readFileSync(filePath))
    const parsed = parseMarkdownLoose(text, { warnings, imageResolver })
    content = parsed.content
    headingCandidate = parsed.firstHeading
  } else if (ext === '.html' || ext === '.htm') {
    const text = decodeTextBuffer(readFileSync(filePath))
    const parsed = parseHtmlToOutline(text, { warnings, imageResolver })
    content = parsed.content
    headingCandidate = parsed.title
  } else if (ext === '.rtf') {
    const raw = decodeTextBuffer(readFileSync(filePath))
    const plain = extractRtfText(raw)
    warnings.push('RTF 已降级为纯文本，样式与图片未保留')
    content = parsePlainTextToOutline(plain).content
  } else {
    const text = decodeTextBuffer(readFileSync(filePath))
    content = parsePlainTextToOutline(text).content
  }

  const nameInfo = parseNameDate(baseTitle)
  const headInfo = headingCandidate ? parseNameDate(headingCandidate) : { date: null, title: '' }
  const diaryDate = nameInfo.date ?? headInfo.date
  let title = nameInfo.title
  if (!title) title = headInfo.title || (headingCandidate && !headInfo.date ? headingCandidate.trim() : '')
  if (!title && diaryDate) title = diaryDate
  if (!title) title = '未命名文档'
  content = stripLeadingOutlineTitle(content, [title, headingCandidate ?? '', baseTitle])
  const kind: 'note' | 'diary' = diaryDate ? 'diary' : 'note'
  return {
    title,
    kind,
    diaryDate: kind === 'diary' ? diaryDate : null,
    diaryGroup: kind === 'diary' && folderPath.length ? folderPath.join(' / ') : null,
    content,
    warnings
  }
}

export async function importEdiaryExports(input: { files?: string[]; folder?: string }): Promise<FileImportReport | null> {
  let entries: ExportEntry[]
  if (input.folder) {
    entries = walkExportFolder(input.folder)
  } else {
    entries = (input.files ?? []).map((filePath) => ({
      filePath,
      folderPath: [],
      supported: SUPPORTED_EXT.has(extname(filePath).toLowerCase())
    }))
  }
  if (!entries.some((e) => e.supported)) {
    throw new Error('请选择 .md / .markdown / .html / .htm / .txt / .rtf 文件或包含它们的文件夹')
  }

  const d = getDatabase()
  const root = await createFolder(null, uniqueRootFolderName('eDiary 导入'))
  const jobId = `job_${randomUUID().replace(/-/g, '').slice(0, 16)}`
  const now = Date.now()
  d.prepare(
    `INSERT INTO import_jobs(id, provider, status, target_folder_id, target_folder_name, total, processed, succeeded, skipped, failed, options_json, created_at, updated_at, finished_at)
     VALUES (?, 'ediary-files', 'completed', ?, ?, ?, 0, 0, 0, 0, ?, ?, ?, ?)`
  ).run(jobId, root.id, root.name, entries.length, JSON.stringify({ mode: input.folder ? 'folder' : 'files' }), now, now, now)

  const insertItem = d.prepare(
    `INSERT INTO import_items(id, job_id, kind, source_id, source_name, target_folder_id, status, error, warnings_json, sort_order)
     VALUES (?, ?, 'doc', ?, ?, ?, ?, ?, ?, ?)`
  )
  const folderCache = new Map<string, string>()
  const ensureFolder = async (folderPath: string[]): Promise<string> => {
    let parent = root.id
    let key = ''
    for (const name of folderPath) {
      key = key ? `${key}/${name}` : name
      let id = folderCache.get(key)
      if (!id) {
        id = (await createFolder(parent, name)).id
        folderCache.set(key, id)
      }
      parent = id
    }
    return parent
  }

  let firstDocId: string | null = null
  let succeeded = 0
  let failed = 0
  let skipped = 0
  const baseDir = input.folder ?? null
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index]
    const itemId = `ii_${randomUUID().replace(/-/g, '').slice(0, 16)}`
    const relName = (baseDir ? relative(baseDir, entry.filePath) : basename(entry.filePath)).replace(/\\/g, '/')
    if (!entry.supported) {
      skipped += 1
      insertItem.run(itemId, jobId, entry.filePath, relName, root.id, 'skipped', '不支持的文件类型，已跳过', '[]', index)
      continue
    }
    try {
      const parsed = parseExportFile(entry.filePath, entry.folderPath)
      const folderId = parsed.kind === 'diary' ? null : await ensureFolder(entry.folderPath)
      const doc = await insertDocument({
        folderId,
        title: parsed.title,
        content: parsed.content,
        source: 'ediary',
        importedAt: Date.now(),
        kind: parsed.kind,
        diaryDate: parsed.diaryDate,
        diaryGroup: parsed.diaryGroup
      })
      if (!firstDocId) firstDocId = doc.id
      succeeded += 1
      insertItem.run(
        itemId,
        jobId,
        entry.filePath,
        relName,
        folderId ?? root.id,
        'done',
        null,
        JSON.stringify(parsed.warnings.slice(0, 50)),
        index
      )
      d.prepare('UPDATE import_items SET local_doc_id = ? WHERE id = ?').run(doc.id, itemId)
    } catch (err) {
      failed += 1
      const message = (err instanceof Error ? err.message : String(err)).slice(0, 300)
      insertItem.run(itemId, jobId, entry.filePath, relName, root.id, 'failed', message, '[]', index)
    }
    if (index % 20 === 19) await new Promise<void>((resolve) => setImmediate(resolve))
  }
  d.prepare(
    'UPDATE import_jobs SET total = ?, processed = ?, succeeded = ?, skipped = ?, failed = ?, updated_at = ? WHERE id = ?'
  ).run(entries.length, entries.length, succeeded, skipped, failed, Date.now(), jobId)
  const job = getImportJob(jobId)
  if (!job) return null
  return { job, firstDocId }
}
