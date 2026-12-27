import { Capacitor } from '@capacitor/core'
import { Share } from '@capacitor/share'
import { strToU8, zipSync } from 'fflate'
import type {
  AssetRecord,
  BootstrapData,
  DocumentMetaPatch,
  DocumentRecord,
  ExportFormat,
  FileImportReport,
  GlitterFoldApi,
  ImportItemView,
  ImportJobView,
  MubuStartParams,
  PMDoc,
  SearchHit
} from '../shared/types'
import { AssetService, assetRelativePath, type AssetFileStore } from '../core/assets'
import { backupAssetPath, collectBackupManifest, restoreBackupFromZip, zipBackup } from '../core/backup'
import { parseMarkdownDocument, parseOpmlDocument } from '../core/docImport'
import { collectAssetIds, contentToEditableMarkdown, exportDocumentToJson, exportDocumentToMarkdown, exportDocumentToOpml, safeFileBase } from '../core/exportDoc'
import { markdownToEditableContent } from '../core/markdownEdit'
import { WorkspaceRepo } from '../core/repo'
import { randomId } from '../core/sqlDriver'
import {
  base64ToBytes,
  dataFileExists,
  dataFileUri,
  fileToBase64,
  fileToBytes,
  pickFiles,
  readDataFile,
  writeCacheFile,
  writeCacheText,
  writeDataFile
} from './files'
import { MobileSqliteDriver } from './sqliteDriver'

declare const __GF_APP_VERSION__: string

const APP_VERSION = typeof __GF_APP_VERSION__ === 'string' ? __GF_APP_VERSION__ : '1.3.0'

const assetUrlMap = new Map<string, string>()

const assetStore: AssetFileStore = {
  async read(record) {
    return readDataFile(assetRelativePath(record))
  },
  async write(record, bytes) {
    const path = assetRelativePath(record)
    if (await dataFileExists(path)) return
    await writeDataFile(path, bytes)
  }
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as unknown as BufferSource)
  let out = ''
  for (const b of new Uint8Array(digest)) out += b.toString(16).padStart(2, '0')
  return out
}

async function refreshAssetUrlMap(repo: WorkspaceRepo): Promise<void> {
  assetUrlMap.clear()
  const rows = await repo.getAllAssetsRaw()
  for (const row of rows) {
    const record = { sha256: String(row.sha256), ext: String(row.ext) }
    const uri = await dataFileUri(assetRelativePath(record))
    if (uri) assetUrlMap.set(String(row.id), Capacitor.convertFileSrc(uri))
  }
}

async function rememberAssetUrl(record: Pick<AssetRecord, 'id' | 'sha256' | 'ext'>): Promise<void> {
  const uri = await dataFileUri(assetRelativePath(record))
  if (uri) assetUrlMap.set(record.id, Capacitor.convertFileSrc(uri))
}

function timestampForName(date = new Date()): string {
  const p2 = (n: number): string => String(n).padStart(2, '0')
  return `${date.getFullYear()}${p2(date.getMonth() + 1)}${p2(date.getDate())}-${p2(date.getHours())}${p2(date.getMinutes())}${p2(date.getSeconds())}`
}

function unavailable<T>(message: string): Promise<T> {
  return Promise.reject(new Error(message))
}

function unsupportedMubu() {
  return unavailable<never>('移动端暂不支持幕布直连导入，请在电脑端导入后通过备份文件迁移')
}

function unsupportedEdiary() {
  return unavailable<never>('移动端暂不支持 eDiary 直连导入，请在电脑端导入后通过备份文件迁移')
}

function buildApi(repo: WorkspaceRepo, service: AssetService): GlitterFoldApi {
  async function buildBackupZipBytes(): Promise<Uint8Array> {
    const manifest = await collectBackupManifest(repo, APP_VERSION)
    const assetFiles: { name: string; bytes: Uint8Array }[] = []
    for (const asset of manifest.tables.assets) {
      const record = { sha256: String(asset.sha256), ext: String(asset.ext) }
      const bytes = await assetStore.read(record)
      if (bytes) assetFiles.push({ name: backupAssetPath(record), bytes })
    }
    return zipBackup(manifest, assetFiles)
  }

  async function importPickedFiles(): Promise<FileImportReport | null> {
    const files = await pickFiles('.md,.markdown,.opml', true)
    if (!files.length) return null
    const existingRoots = new Set(
      (await repo.getAllFolders()).filter((f) => f.parentId === null && f.deletedAt === null).map((f) => f.name)
    )
    let folderName = '导入'
    if (existingRoots.has(folderName)) {
      for (let i = 2; i < 1000; i += 1) {
        if (!existingRoots.has(`导入 (${i})`)) {
          folderName = `导入 (${i})`
          break
        }
      }
    }
    const folder = await repo.createFolder(null, folderName)
    const now = Date.now()
    const jobId = randomId('job')
    const items: ImportItemView[] = []
    let firstDocId: string | null = null
    let succeeded = 0
    let failed = 0
    for (const file of files) {
      const itemId = randomId('ii')
      const fileName = file.name || '未命名文件'
      const fallbackTitle = fileName.replace(/\.(md|markdown|opml)$/i, '')
      try {
        const text = await file.text()
        const parsed = /\.opml$/i.test(fileName)
          ? parseOpmlDocument(text, fallbackTitle)
          : parseMarkdownDocument(text, fallbackTitle)
        const doc = await repo.insertDocument({
          folderId: folder.id,
          title: parsed.title || fallbackTitle,
          content: parsed.content,
          source: 'file',
          importedAt: now
        })
        if (!firstDocId) firstDocId = doc.id
        succeeded += 1
        items.push({
          id: itemId,
          kind: 'doc',
          sourceId: fileName,
          sourceName: fileName,
          status: 'done',
          error: null,
          localDocId: doc.id,
          warnings: parsed.warnings.slice(0, 50)
        })
      } catch (err) {
        failed += 1
        items.push({
          id: itemId,
          kind: 'doc',
          sourceId: fileName,
          sourceName: fileName,
          status: 'failed',
          error: (err instanceof Error ? err.message : String(err)).slice(0, 300),
          localDocId: null,
          warnings: []
        })
      }
    }
    const job: ImportJobView = {
      id: jobId,
      provider: 'files',
      status: 'completed',
      targetFolderId: folder.id,
      targetFolderName: folder.name,
      total: files.length,
      processed: files.length,
      succeeded,
      skipped: 0,
      failed,
      currentItem: null,
      items,
      createdAt: now,
      finishedAt: Date.now(),
      error: null
    }
    return { job, firstDocId }
  }

  async function saveImageRecords(files: File[]): Promise<AssetRecord[]> {
    const records: AssetRecord[] = []
    for (const file of files) {
      const base64 = await fileToBase64(file)
      const record = await service.saveImageBuffer(base64ToBytes(base64), file.name || null, null)
      await rememberAssetUrl(record)
      records.push(record)
    }
    return records
  }

  return {
    workspace: {
      bootstrap: async (): Promise<BootstrapData> => {
        const lastBackupRaw = await repo.getSetting('lastBackupAt')
        return repo.getBootstrap({
          dataDir: '应用私有目录',
          backupDir: '应用私有目录/backups',
          lastBackupAt: lastBackupRaw ? Number(lastBackupRaw) : null,
          appVersion: APP_VERSION
        })
      },
      createFolder: (parentId, name) => repo.createFolder(parentId, name),
      renameFolder: (id, name) => repo.renameFolder(id, name),
      moveFolder: (id, parentId) => repo.moveFolder(id, parentId),
      trashFolder: (id) => repo.trashFolder(id),
      restoreFolder: (id) => repo.restoreFolder(id),
      purgeFolder: (id) => repo.purgeFolder(id),
      createDocument: (folderId, title) => repo.createDocument(folderId, title),
      createDiary: (date, title) => repo.createDiary(date, title),
      getDocument: (id) => repo.getDocument(id),
      saveDocument: (id, content: PMDoc, title) => repo.saveDocument(id, content, title),
      saveDocumentSync: (id, content: PMDoc, title) => {
        void repo.saveDocument(id, content, title).catch((err) => console.error('保存失败', err))
        return true
      },
      updateDocumentMeta: (id, patch: DocumentMetaPatch) => repo.updateDocumentMeta(id, patch),
      trashDocument: (id) => repo.trashDocument(id),
      restoreDocument: (id) => repo.restoreDocument(id),
      purgeDocument: (id) => repo.purgeDocument(id),
      mergeDocuments: (input) => repo.mergeDocuments(input),
      search: (query): Promise<SearchHit[]> => repo.searchDocuments(query),
      contentToMarkdown: async (content: PMDoc) => contentToEditableMarkdown(content),
      markdownToContent: async (markdown: string) => markdownToEditableContent(markdown)
    },
    assets: {
      pickImages: async () => saveImageRecords(await pickFiles('image/*', true)),
      saveBase64: async (base64: string, originalName?: string) => {
        const record = await service.saveImageBuffer(base64ToBytes(base64), originalName ?? null, null)
        await rememberAssetUrl(record)
        return record
      }
    },
    exporter: {
      exportDocument: async (id: string, format: ExportFormat) => {
        if (!['md', 'opml', 'json'].includes(format)) throw new Error('不支持的导出格式')
        const doc = await repo.getDocument(id, false)
        if (!doc) throw new Error('文档不存在')
        const base = safeFileBase(doc.title)
        if (format === 'opml' || format === 'json') {
          const text = format === 'opml' ? exportDocumentToOpml(doc, doc.title) : exportDocumentToJson(doc, doc.title)
          const name = `${base}.${format}`
          const uri = await writeCacheText(name, text)
          await Share.share({ title: name, files: [uri], dialogTitle: '导出文档' })
          return name
        }
        const assetIds = collectAssetIds(doc.content)
        const mdFiles: { name: string; bytes: Uint8Array }[] = []
        const linkMap = new Map<string, string>()
        for (const assetId of assetIds) {
          const asset = await service.getAsset(assetId)
          if (!asset) continue
          const bytes = await assetStore.read(asset)
          if (!bytes) continue
          const fileName = `${asset.sha256.slice(0, 12)}.${asset.ext}`
          const relPath = `${base}.assets/${fileName}`
          mdFiles.push({ name: relPath, bytes })
          linkMap.set(assetId, relPath)
        }
        const md = exportDocumentToMarkdown(doc, doc.title, (assetId) => linkMap.get(assetId) ?? null)
        if (!mdFiles.length) {
          const name = `${base}.md`
          const uri = await writeCacheText(name, md)
          await Share.share({ title: name, files: [uri], dialogTitle: '导出文档' })
          return name
        }
        const zipBytes = zipSync({ [`${base}.md`]: strToU8(md), ...Object.fromEntries(mdFiles.map((f) => [f.name, f.bytes])) })
        const name = `${base}.zip`
        const uri = await writeCacheFile(name, zipBytes)
        await Share.share({ title: name, files: [uri], dialogTitle: '导出文档' })
        return name
      },
      saveBinary: async (defaultName: string, dataUrlOrBase64: string) => {
        const cleanName = String(defaultName || '导出文件').replace(/[\\/:*?"<>|]/g, '_')
        const raw = String(dataUrlOrBase64 || '')
        const base64 = raw.includes(',') ? raw.slice(raw.indexOf(',') + 1) : raw
        const uri = await writeCacheFile(cleanName, base64ToBytes(base64))
        await Share.share({ title: cleanName, files: [uri], dialogTitle: '导出文件' })
        return cleanName
      },
      backupAll: async () => {
        const name = `拾光折备份-${timestampForName()}.zip`
        const bytes = await buildBackupZipBytes()
        const uri = await writeCacheFile(name, bytes)
        await repo.setSetting('lastBackupAt', String(Date.now()))
        await Share.share({ title: name, files: [uri], dialogTitle: '导出完整备份' })
        return name
      },
      restoreBackup: async () => {
        const files = await pickFiles('.zip,application/zip', false)
        if (!files.length) return false
        const bytes = await fileToBytes(files[0])
        await restoreBackupFromZip(bytes, {
          repo,
          saveAsset: async (asset, data) => {
            await assetStore.write({ sha256: String(asset.sha256), ext: String(asset.ext) }, data)
          },
          backupCurrent: async () => {
            const zipBytes = await buildBackupZipBytes()
            const stamp = new Date().toISOString().replace(/[:.]/g, '-')
            await writeDataFile(`backups/pre-restore-${stamp}.zip`, zipBytes)
          }
        })
        await refreshAssetUrlMap(repo)
        return true
      },
      openDataDir: async () => undefined,
      cleanupImportCache: async () => undefined
    },
    importer: {
      mubuDetect: async () => ({
        available: false,
        reason: '移动端暂不支持幕布直连导入，请在电脑端导入后通过备份文件迁移'
      }),
      mubuLogin: async () => false,
      mubuFetchTree: () => unsupportedMubu(),
      mubuStart: (_params: MubuStartParams) => unsupportedMubu(),
      mubuGetJob: async () => null,
      mubuResumeJob: () => unsupportedMubu(),
      mubuRetryFailed: () => unsupportedMubu(),
      mubuPauseJob: async () => undefined,
      mubuCancelJob: async () => undefined,
      mubuLatestJob: async () => null,
      importFiles: () => importPickedFiles(),
      openMubu: async () => false,
      ediaryDetect: async () => ({
        available: false,
        supported: false,
        edfFiles: [],
        reason: '移动端暂不支持 eDiary 直连导入，请在电脑端导入后通过备份文件迁移'
      }),
      ediaryPickExe: async () => null,
      ediaryPickFile: async () => null,
      ediaryFetchTree: () => unsupportedEdiary(),
      ediaryStart: () => unsupportedEdiary(),
      ediaryGetJob: async () => null,
      ediaryResumeJob: () => unsupportedEdiary(),
      ediaryRetryFailed: () => unsupportedEdiary(),
      ediaryPauseJob: async () => undefined,
      ediaryCancelJob: async () => undefined,
      ediaryLatestJob: async () => null,
      importEdiaryFiles: () => unsupportedEdiary(),
      importEdiaryFolder: () => unsupportedEdiary()
    }
  }
}

let booted: Promise<{ resolveAssetUrl: (assetId: string) => string | null }> | null = null

export function initMobileApi(): Promise<{ resolveAssetUrl: (assetId: string) => string | null }> {
  if (booted) return booted
  booted = (async () => {
    const driver = new MobileSqliteDriver()
    await driver.open()
    const repo = new WorkspaceRepo(driver)
    await repo.init()
    const service = new AssetService({ repo, store: assetStore, sha256: sha256Hex })
    await refreshAssetUrlMap(repo)
    window.glitterfold = buildApi(repo, service)
    return { resolveAssetUrl: (assetId: string) => assetUrlMap.get(assetId) ?? null }
  })()
  return booted
}
