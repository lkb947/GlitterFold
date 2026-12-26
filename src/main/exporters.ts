import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, statSync, unlinkSync } from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'
import AdmZip from 'adm-zip'
import type { DocumentMeta, DocumentRecord, PMDoc, PMNode } from '../shared/types'
import {
  findNodeById,
  getOutlineBody,
  getOutlineChildren,
  isOutlineNode,
  nodeLabel,
  plainTextFromInline
} from '../shared/outline'
import {
  getAllAssetsRaw,
  getAllDocumentsRaw,
  getAllFolders,
  getBootstrap,
  getDatabase,
  getDocument,
  getSetting,
  replaceAllData,
  setSetting,
  withTransaction
} from './db'
import { assetFilePath, ensureAssetFileCopy, getAsset } from './assets'

function xmlEscape(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function inlineToMarkdown(nodes: PMNode[] | undefined): string {
  if (!nodes) return ''
  let out = ''
  for (const node of nodes) {
    if (node.type === 'hardBreak') {
      out += '<br>'
      continue
    }
    if (node.type !== 'text') {
      out += inlineToMarkdown(node.content)
      continue
    }
    let text = node.text ?? ''
    const marks = node.marks ?? []
    const types = new Set(marks.map((m) => m.type))
    if (types.has('code')) text = `\`${text}\``
    if (types.has('strike')) text = `~~${text}~~`
    if (types.has('italic')) text = `*${text}*`
    if (types.has('bold')) text = `**${text}**`
    if (types.has('underline')) text = `<u>${text}</u>`
    const link = marks.find((m) => m.type === 'link')
    if (link && typeof link.attrs?.href === 'string') {
      text = `[${text}](${link.attrs.href})`
    }
    out += text
  }
  return out
}

export type AssetLinker = (assetId: string) => string | null

function defaultImagePath(node: PMNode): string {
  const id = String(node.attrs?.assetId || '')
  const alt = String(node.attrs?.alt || node.attrs?.caption || '图片')
  return id ? `assets/${id}` : alt
}

interface RenderMarkdownOptions {
  noteCallout?: boolean
}

function renderMarkdownNodes(
  nodes: PMNode[] | undefined,
  depth: number,
  lines: string[],
  assetLinker?: AssetLinker,
  opts: RenderMarkdownOptions = {}
): void {
  const indent = '  '.repeat(depth)
  for (const node of nodes ?? []) {
    if (!isOutlineNode(node)) continue
    const body = getOutlineBody(node)
    const kind = String(node.attrs?.kind || 'text')
    const checked = node.attrs?.checked
    const noteText = String(node.attrs?.note || '').trim()
    const childNodes = getOutlineChildren(node)
    const isEmptyLeaf =
      (kind === 'text' || kind === 'quote') &&
      !plainTextFromInline(body?.content).trim() &&
      !noteText &&
      childNodes.length === 0
    if (isEmptyLeaf) continue
    const checkbox = checked === true ? '[x] ' : checked === false ? '[ ] ' : ''

    if (kind === 'image' && body) {
      const assetId = body.attrs?.assetId ? String(body.attrs.assetId) : ''
      const caption = String(body.attrs?.caption || body.attrs?.alt || '图片')
      const src =
        (assetId && assetLinker ? assetLinker(assetId) : null) ||
        (body.attrs?.src ? String(body.attrs.src) : null) ||
        defaultImagePath({ ...body, attrs: { ...body.attrs, assetId } })
      lines.push(`${indent}- ${checkbox}![${caption}](${src})`)
    } else if (kind === 'code' && body) {
      const lang = String(body.attrs?.language || '')
      const code = plainTextFromInline(body.content)
      lines.push(`${indent}- ${checkbox}\`\`\`${lang}`)
      for (const codeLine of code.split('\n')) {
        lines.push(`${indent}  ${codeLine}`)
      }
      lines.push(`${indent}  \`\`\``)
    } else if (kind === 'table' && body) {
      const rows = (body.content ?? []).map((row) =>
        (row.content ?? []).map((cell) => {
          const inline = cell.content?.flatMap((p) => p.content ?? []) ?? []
          return inlineToMarkdown(inline).replace(/\|/g, '\\|').replace(/\n/g, ' ')
        })
      )
      rows.forEach((cells, rowIndex) => {
        lines.push(`${indent}${rowIndex === 0 ? '- ' : '  '}| ${cells.join(' | ')} |`)
        if (rowIndex === 0) {
          lines.push(`${indent}  | ${cells.map(() => '---').join(' | ')} |`)
        }
      })
    } else {
      const inline = body?.type === 'outlineBody' || body?.type === 'quoteBody' ? body.content : []
      const bodyMd = inlineToMarkdown(inline)
      const quotePrefix = kind === 'quote' ? '> ' : ''
      lines.push(`${indent}- ${checkbox}${quotePrefix}${bodyMd}`.replace(/\s+$/, ' '))
    }

    const note = String(node.attrs?.note || '').trim()
    if (note) {
      if (opts.noteCallout) lines.push(`${indent}  > [!NOTE]`)
      for (const noteLine of note.split(/\r?\n/)) {
        lines.push(`${indent}  > ${noteLine}`)
      }
    }
    const children = getOutlineChildren(node)
    if (children.length) renderMarkdownNodes(children, depth + 1, lines, assetLinker, opts)
  }
}

export function exportDocumentToMarkdown(
  doc: DocumentRecord,
  title: string,
  assetLinker?: AssetLinker
): string {
  const lines: string[] = [`# ${title || doc.title}`, '']
  renderMarkdownNodes(doc.content.content, 0, lines, assetLinker)
  return `${lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`
}

export function contentToEditableMarkdown(content: PMDoc): string {
  const lines: string[] = []
  renderMarkdownNodes(
    content.content,
    0,
    lines,
    (assetId) => `asset://local/${encodeURIComponent(assetId)}`,
    { noteCallout: true }
  )
  return `${lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`
}

function opmlNodes(nodes: PMNode[] | undefined, depth: number, lines: string[]): void {
  const pad = '  '.repeat(depth)
  for (const node of nodes ?? []) {
    if (!isOutlineNode(node)) continue
    const kind = String(node.attrs?.kind || 'text')
    const note = String(node.attrs?.note || '').trim()
    const children = getOutlineChildren(node)
    if ((kind === 'text' || kind === 'quote') && !nodeLabel(node).trim() && !note && children.length === 0) continue
    const text = nodeLabel(node).replace(/\s+/g, ' ').trim() || '空节点'
    const noteAttr = note ? ` _note="${xmlEscape(note)}"` : ''
    if (children.length) {
      lines.push(`${pad}<outline text="${xmlEscape(text)}"${noteAttr}>`)
      opmlNodes(children, depth + 1, lines)
      lines.push(`${pad}</outline>`)
    } else {
      lines.push(`${pad}<outline text="${xmlEscape(text)}"${noteAttr}/>`)
    }
  }
}

export function exportDocumentToOpml(doc: DocumentRecord, title: string): string {
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<opml version="2.0">',
    '  <head>',
    `    <title>${xmlEscape(title)}</title>`,
    '  </head>',
    '  <body>',
    `    <outline text="${xmlEscape(title)}">`
  ]
  opmlNodes(doc.content.content, 3, lines)
  lines.push('    </outline>', '  </body>', '</opml>', '')
  return lines.join('\n')
}

export function exportDocumentToJson(doc: DocumentRecord, title: string): string {
  return JSON.stringify(
    {
      format: 'glitterfold-document',
      version: 2,
      exportedAt: new Date().toISOString(),
      title,
      kind: doc.kind,
      diaryDate: doc.diaryDate,
      diaryGroup: doc.diaryGroup,
      tags: doc.tags,
      content: doc.content
    },
    null,
    2
  )
}

export function collectAssetIds(doc: PMDoc): string[] {
  const ids = new Set<string>()
  const walk = (nodes: PMNode[] | undefined): void => {
    for (const node of nodes ?? []) {
      const body = getOutlineBody(node)
      if (body) {
        if (body.type === 'imageBlock' && body.attrs?.assetId) ids.add(String(body.attrs.assetId))
        walk(getOutlineChildren(node))
      } else if (node.content) {
        walk(node.content)
      }
    }
  }
  walk(doc.content)
  return [...ids]
}

function safeFileBase(title: string): string {
  return (title || '未命名文档').replace(/[\\/:*?"<>|]/g, '_').slice(0, 80) || '未命名文档'
}

export function prepareDocumentExport(
  doc: DocumentRecord,
  format: 'md' | 'opml' | 'json',
  targetPath: string
): string {
  const dir = dirname(targetPath)
  mkdirSync(dir, { recursive: true })
  if (format === 'opml') {
    writeFileSync(targetPath, exportDocumentToOpml(doc, doc.title), 'utf8')
    return targetPath
  }
  if (format === 'json') {
    writeFileSync(targetPath, exportDocumentToJson(doc, doc.title), 'utf8')
    return targetPath
  }
  const assetsDirName = `${safeFileBase(baseFilename(targetPath))}.assets`
  const assetsDir = join(dir, assetsDirName)
  const assetIds = collectAssetIds(doc.content)
  const copied = new Map<string, string>()
  if (assetIds.length) mkdirSync(assetsDir, { recursive: true })
  for (const assetId of assetIds) {
    const asset = getAsset(assetId)
    if (!asset) continue
    const src = assetFilePath(asset)
    if (!existsSync(src)) continue
    const fileName = `${asset.sha256.slice(0, 12)}.${asset.ext}`
    copyFileSync(src, join(assetsDir, fileName))
    copied.set(assetId, `${assetsDirName}/${fileName}`)
  }
  const md = exportDocumentToMarkdown(doc, doc.title, (assetId) => copied.get(assetId) ?? null)
  writeFileSync(targetPath, md, 'utf8')
  return targetPath
}

function baseFilename(filePath: string): string {
  const name = basename(filePath)
  const ext = extname(name)
  return ext ? name.slice(0, -ext.length) : name
}

export function defaultExportName(doc: DocumentRecord, format: 'md' | 'opml' | 'json'): string {
  return `${safeFileBase(doc.title)}.${format}`
}

// ---------------------------------------------------------------- backups

export function backupRootFrom(userDataDir: string): string {
  const dir = join(userDataDir, 'backups')
  mkdirSync(dir, { recursive: true })
  return dir
}

export function createBackupZip(targetPath: string, appVersion: string): string {
  const dir = dirname(targetPath)
  mkdirSync(dir, { recursive: true })
  const zip = new AdmZip()
  const manifest = {
    format: 'glitterfold-backup',
    version: 2,
    exportedAt: new Date().toISOString(),
    appVersion,
    tables: {
      folders: getAllFolders().map((f) => ({
        id: f.id,
        name: f.name,
        parent_id: f.parentId,
        sort_order: f.sortOrder,
        created_at: f.createdAt,
        updated_at: f.updatedAt,
        deleted_at: f.deletedAt,
        trash_root_id: f.trashRootId
      })),
      documents: getAllDocumentsRaw(),
      assets: getAllAssetsRaw()
    }
  }
  zip.addFile('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'))
  for (const asset of getAllAssetsRaw()) {
    const filePath = assetFilePath({ sha256: String(asset.sha256), ext: String(asset.ext) })
    if (existsSync(filePath)) {
      zip.addFile(`assets/${asset.sha256}.${asset.ext}`, readFileSync(filePath))
    }
  }
  writeFileSync(targetPath, zip.toBuffer())
  return targetPath
}

export function pruneAutoBackups(backupDir: string, keep = 7): void {
  if (!existsSync(backupDir)) return
  const files = readdirSync(backupDir)
    .filter((f) => /^auto-\d{4}-\d{2}-\d{2}\.zip$/.test(f))
    .map((f) => ({ f, mtime: statSync(join(backupDir, f)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime)
  for (const extra of files.slice(keep)) {
    try {
      unlinkSync(join(backupDir, extra.f))
    } catch {
      // ignore cleanup failure
    }
  }
}

export function ensureDailyBackup(backupDir: string, appVersion: string): string | null {
  const today = new Date()
  const y = today.getFullYear()
  const m = String(today.getMonth() + 1).padStart(2, '0')
  const d = String(today.getDate()).padStart(2, '0')
  const dateKey = `${y}-${m}-${d}`
  if (getSetting('lastAutoBackupDate') === dateKey) return null
  const docs = getAllDocumentsRaw()
  // 没有本地文档时不必生成空备份
  if (!docs.length) {
    setSetting('lastAutoBackupDate', dateKey)
    return null
  }
  const target = join(backupDir, `auto-${dateKey}.zip`)
  createBackupZip(target, appVersion)
  setSetting('lastAutoBackupDate', dateKey)
  setSetting('lastBackupAt', String(Date.now()))
  pruneAutoBackups(backupDir, 7)
  return target
}

export function restoreBackupZip(zipPath: string, backupDir: string, appVersion: string): void {
  const zip = new AdmZip(zipPath)
  const manifestEntry = zip.getEntry('manifest.json')
  if (!manifestEntry) throw new Error('备份文件缺少 manifest.json')
  const manifest = JSON.parse(manifestEntry.getData().toString('utf8'))
  if (manifest?.format !== 'glitterfold-backup' || manifest.version !== 2 || !manifest.tables) {
    throw new Error('这不是有效的拾光折备份文件')
  }
  const tables = manifest.tables as { folders?: any[]; documents?: any[]; assets?: any[] }
  const docs = Array.isArray(tables.documents) ? tables.documents : []
  const folders = Array.isArray(tables.folders) ? tables.folders : []
  const assets = Array.isArray(tables.assets) ? tables.assets : []
  const folderIds = new Set(folders.map((f) => String(f.id)))
  for (const folder of folders) {
    if (folder.parent_id != null && !folderIds.has(String(folder.parent_id))) {
      throw new Error('备份中的文件夹引用无效')
    }
  }
  const seenEdiary = new Set<string>()
  for (const doc of docs) {
    const kind = doc.kind === 'diary' ? 'diary' : 'note'
    if (kind !== 'diary' && doc.folder_id != null && !folderIds.has(String(doc.folder_id))) {
      throw new Error('备份中的文件夹引用无效')
    }
    if (doc.ediary_id != null && String(doc.ediary_id)) {
      const key = String(doc.ediary_id)
      if (seenEdiary.has(key)) throw new Error('备份中存在重复的 eDiary 记录标识')
      seenEdiary.add(key)
    }
  }

  // 恢复前先自动保留一份当前数据
  try {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    createBackupZip(join(backupDir, `pre-restore-${stamp}.zip`), appVersion)
  } catch {
    // 当前库可能为空或损坏，不阻塞恢复
  }

  // 先落图片资源（按哈希命名，幂等）
  for (const asset of assets) {
    const entry = zip.getEntry(`assets/${asset.sha256}.${asset.ext}`)
    if (!entry) continue
    ensureAssetFileCopy({ sha256: String(asset.sha256), ext: String(asset.ext) }, entry.getData())
  }
  // 清理数据库里的旧 assets 记录后整体替换
  const db = getDatabase()
  withTransaction(() => {
    replaceAllData({ folders, documents: docs, assets })
    void db
  })
}

export function getBootstrapWithBackup(backupDir: string, appVersion: string) {
  const lastBackupRaw = getSetting('lastBackupAt')
  return getBootstrap({
    backupDir,
    lastBackupAt: lastBackupRaw ? Number(lastBackupRaw) : null,
    appVersion
  })
}

export { findNodeById, getDocument, setSetting }
