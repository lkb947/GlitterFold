import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, statSync, unlinkSync } from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'
import type { DocumentRecord } from '../shared/types'
import { backupAssetPath, collectBackupManifest, restoreBackupFromZip, zipBackup } from '../core/backup'
import { collectAssetIds, exportDocumentToJson, exportDocumentToMarkdown, exportDocumentToOpml, safeFileBase } from '../core/exportDoc'
import { assetFilePath, ensureAssetFileCopy, getAsset } from './assets'
import { findNodeById, getBootstrap, getAllDocumentsRaw, getDocument, getRepo, getSetting, setSetting } from './db'

export {
  collectAssetIds,
  contentToEditableMarkdown,
  defaultExportName,
  exportDocumentToJson,
  exportDocumentToMarkdown,
  exportDocumentToOpml
} from '../core/exportDoc'

export { findNodeById, getDocument, setSetting }

export async function prepareDocumentExport(
  doc: DocumentRecord,
  format: 'md' | 'opml' | 'json',
  targetPath: string
): Promise<string> {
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
    const asset = await getAsset(assetId)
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

// ---------------------------------------------------------------- backups

export function backupRootFrom(userDataDir: string): string {
  const dir = join(userDataDir, 'backups')
  mkdirSync(dir, { recursive: true })
  return dir
}

export async function createBackupZip(targetPath: string, appVersion: string): Promise<string> {
  const dir = dirname(targetPath)
  mkdirSync(dir, { recursive: true })
  const manifest = await collectBackupManifest(getRepo(), appVersion)
  const assetFiles: { name: string; bytes: Uint8Array }[] = []
  for (const asset of manifest.tables.assets) {
    const record = { sha256: String(asset.sha256), ext: String(asset.ext) }
    const filePath = assetFilePath(record)
    if (existsSync(filePath)) {
      assetFiles.push({ name: backupAssetPath(record), bytes: new Uint8Array(readFileSync(filePath)) })
    }
  }
  writeFileSync(targetPath, zipBackup(manifest, assetFiles))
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

export async function ensureDailyBackup(backupDir: string, appVersion: string): Promise<string | null> {
  const today = new Date()
  const y = today.getFullYear()
  const m = String(today.getMonth() + 1).padStart(2, '0')
  const d = String(today.getDate()).padStart(2, '0')
  const dateKey = `${y}-${m}-${d}`
  if ((await getSetting('lastAutoBackupDate')) === dateKey) return null
  const docs = await getAllDocumentsRaw()
  // 没有本地文档时不必生成空备份
  if (!docs.length) {
    await setSetting('lastAutoBackupDate', dateKey)
    return null
  }
  const target = join(backupDir, `auto-${dateKey}.zip`)
  await createBackupZip(target, appVersion)
  await setSetting('lastAutoBackupDate', dateKey)
  await setSetting('lastBackupAt', String(Date.now()))
  pruneAutoBackups(backupDir, 7)
  return target
}

export async function restoreBackupZip(zipPath: string, backupDir: string, appVersion: string): Promise<void> {
  const zipBytes = new Uint8Array(readFileSync(zipPath))
  await restoreBackupFromZip(zipBytes, {
    repo: getRepo(),
    saveAsset: async (asset, bytes) => {
      await ensureAssetFileCopy({ sha256: String(asset.sha256), ext: String(asset.ext) }, bytes)
    },
    backupCurrent: async () => {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-')
      await createBackupZip(join(backupDir, `pre-restore-${stamp}.zip`), appVersion)
    }
  })
}

export async function getBootstrapWithBackup(backupDir: string, appVersion: string) {
  const lastBackupRaw = await getSetting('lastBackupAt')
  return getBootstrap({
    backupDir,
    lastBackupAt: lastBackupRaw ? Number(lastBackupRaw) : null,
    appVersion
  })
}
