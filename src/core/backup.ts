import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import type { WorkspaceRepo } from './repo'

export const BACKUP_FORMAT = 'glitterfold-backup'
export const BACKUP_VERSION = 2

export interface BackupTables {
  folders: any[]
  documents: any[]
  assets: any[]
}

export interface BackupManifest {
  format: string
  version: number
  exportedAt: string
  appVersion: string
  tables: BackupTables
}

export interface BackupAssetFile {
  name: string
  bytes: Uint8Array
}

export function backupAssetPath(asset: { sha256: string; ext: string }): string {
  return `assets/${asset.sha256}.${asset.ext}`
}

export function buildBackupManifest(tables: BackupTables, appVersion: string): BackupManifest {
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    appVersion,
    tables
  }
}

export async function collectBackupManifest(repo: WorkspaceRepo, appVersion: string): Promise<BackupManifest> {
  const folders = (await repo.getAllFolders()).map((f) => ({
    id: f.id,
    name: f.name,
    parent_id: f.parentId,
    sort_order: f.sortOrder,
    created_at: f.createdAt,
    updated_at: f.updatedAt,
    deleted_at: f.deletedAt,
    trash_root_id: f.trashRootId
  }))
  const documents = await repo.getAllDocumentsRaw()
  const assets = await repo.getAllAssetsRaw()
  return buildBackupManifest({ folders, documents, assets }, appVersion)
}

export function zipBackup(manifest: BackupManifest, assetFiles: BackupAssetFile[]): Uint8Array {
  const files: Record<string, Uint8Array> = {
    'manifest.json': strToU8(JSON.stringify(manifest, null, 2))
  }
  for (const asset of assetFiles) {
    files[asset.name] = asset.bytes
  }
  return zipSync(files, { level: 6 })
}

export function readBackupZip(bytes: Uint8Array): { manifest: any; assetFiles: Map<string, Uint8Array> } {
  let unzipped: Record<string, Uint8Array>
  try {
    unzipped = unzipSync(bytes)
  } catch {
    throw new Error('备份文件无法解压，可能已损坏')
  }
  const manifestBytes = unzipped['manifest.json']
  if (!manifestBytes) throw new Error('备份文件缺少 manifest.json')
  let manifest: any
  try {
    manifest = JSON.parse(strFromU8(manifestBytes))
  } catch {
    throw new Error('备份文件 manifest.json 格式无效')
  }
  const assetFiles = new Map<string, Uint8Array>()
  for (const [name, data] of Object.entries(unzipped)) {
    if (name.startsWith('assets/')) assetFiles.set(name, data)
  }
  return { manifest, assetFiles }
}

export function validateBackupManifest(manifest: any): BackupTables {
  if (manifest?.format !== BACKUP_FORMAT || manifest.version !== BACKUP_VERSION || !manifest.tables) {
    throw new Error('这不是有效的拾光折备份文件')
  }
  const raw = manifest.tables as { folders?: any[]; documents?: any[]; assets?: any[] }
  const docs = Array.isArray(raw.documents) ? raw.documents : []
  const folders = Array.isArray(raw.folders) ? raw.folders : []
  const assets = Array.isArray(raw.assets) ? raw.assets : []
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
  return { folders, documents: docs, assets }
}

export interface RestoreBackupDeps {
  repo: WorkspaceRepo
  saveAsset: (asset: any, bytes: Uint8Array) => Promise<void>
  /** 恢复前自动保留一份当前数据；失败不阻塞恢复 */
  backupCurrent: () => Promise<void>
}

export async function restoreBackupFromZip(zipBytes: Uint8Array, deps: RestoreBackupDeps): Promise<BackupTables> {
  const { manifest, assetFiles } = readBackupZip(zipBytes)
  const tables = validateBackupManifest(manifest)
  try {
    await deps.backupCurrent()
  } catch {
    // 当前库可能为空或损坏，不阻塞恢复
  }
  for (const asset of tables.assets) {
    const bytes = assetFiles.get(backupAssetPath(asset))
    if (!bytes) continue
    await deps.saveAsset(asset, bytes)
  }
  await deps.repo.replaceAllData(tables)
  return tables
}
