import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { AssetRecord } from '../shared/types'
import { AssetService, assetRelativePath, detectImageType, type AssetFileStore } from '../core/assets'
import { randomId } from '../core/sqlDriver'
import { getDataDirectory, getDatabase, getRepo } from './db'

export { detectImageType } from '../core/assets'
export type { DetectedImage } from '../core/assets'

export function assetFilePath(record: Pick<AssetRecord, 'sha256' | 'ext'>): string {
  return join(getDataDirectory(), assetRelativePath(record))
}

const desktopStore: AssetFileStore = {
  async read(record) {
    const filePath = assetFilePath(record)
    return existsSync(filePath) ? new Uint8Array(readFileSync(filePath)) : null
  },
  async write(record, bytes) {
    const filePath = assetFilePath(record)
    if (existsSync(filePath)) return
    mkdirSync(dirname(filePath), { recursive: true })
    writeFileSync(filePath, bytes)
  }
}

function service(): AssetService {
  return new AssetService({
    repo: getRepo(),
    store: desktopStore,
    sha256: async (bytes) => createHash('sha256').update(bytes).digest('hex')
  })
}

export async function getAsset(id: string): Promise<AssetRecord | null> {
  return service().getAsset(id)
}

export async function saveImageBuffer(
  buffer: Uint8Array,
  originalName?: string | null,
  sourceUrl?: string | null
): Promise<AssetRecord> {
  return service().saveImageBuffer(buffer, originalName, sourceUrl)
}

export async function saveImageFile(filePath: string): Promise<AssetRecord> {
  const buffer = readFileSync(filePath)
  return service().saveImageBuffer(new Uint8Array(buffer), filePath.split(/[\\/]/).pop() ?? null, null)
}

export async function saveImageBase64(base64: string, originalName?: string): Promise<AssetRecord> {
  const cleaned = base64.replace(/^data:[^;]+;base64,/, '')
  const bytes = new Uint8Array(Buffer.from(cleaned, 'base64'))
  return service().saveImageBuffer(bytes, originalName ?? null, null)
}

export async function ensureAssetFileCopy(record: { sha256: string; ext: string }, buffer: Uint8Array): Promise<void> {
  await desktopStore.write(record, buffer)
}

// ---------------------------------------------------------------- 桌面导入器专用同步路径
// 导入器整体为同步解析流程（图片解析回调同步），直接走 node:sqlite 与本地文件

function rowToAssetRecord(row: any): AssetRecord {
  return {
    id: String(row.id),
    sha256: String(row.sha256),
    mime: String(row.mime),
    ext: String(row.ext),
    bytes: Number(row.bytes),
    originalName: row.original_name ? String(row.original_name) : null,
    createdAt: Number(row.created_at)
  }
}

function saveImageBufferSync(buffer: Uint8Array, originalName?: string | null, sourceUrl?: string | null): AssetRecord {
  const detected = detectImageType(buffer, originalName)
  if (!detected) throw new Error('仅支持 PNG、JPG、GIF、WebP、BMP 图片（不支持 SVG）')
  const sha256 = createHash('sha256').update(buffer).digest('hex')
  const d = getDatabase()
  const existing = d.prepare('SELECT * FROM assets WHERE sha256 = ?').get(sha256) as any
  if (existing) return rowToAssetRecord(existing)
  const record: AssetRecord = {
    id: randomId('a'),
    sha256,
    mime: detected.mime,
    ext: detected.ext,
    bytes: buffer.length,
    originalName: originalName ?? null,
    createdAt: Date.now()
  }
  const filePath = assetFilePath(record)
  if (!existsSync(filePath)) {
    mkdirSync(dirname(filePath), { recursive: true })
    writeFileSync(filePath, buffer)
  }
  d.prepare(
    'INSERT INTO assets(id, sha256, mime, ext, bytes, original_name, source_url, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(record.id, sha256, record.mime, record.ext, record.bytes, record.originalName, sourceUrl ?? null, record.createdAt)
  return record
}

export function saveImageBufferRaw(buffer: Uint8Array, originalName?: string | null, sourceUrl?: string | null): AssetRecord {
  return saveImageBufferSync(buffer, originalName, sourceUrl)
}

export function saveImageFileRaw(filePath: string): AssetRecord {
  const buffer = readFileSync(filePath)
  return saveImageBufferSync(new Uint8Array(buffer), filePath.split(/[\\/]/).pop() ?? null, null)
}

export function saveImageBase64Raw(base64: string, originalName?: string): AssetRecord {
  const cleaned = base64.replace(/^data:[^;]+;base64,/, '')
  return saveImageBufferSync(new Uint8Array(Buffer.from(cleaned, 'base64')), originalName ?? null, null)
}
