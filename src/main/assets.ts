import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import type { AssetRecord } from '../shared/types'
import { getDataDirectory, getDatabase } from './db'

function assetsRoot(): string {
  return join(getDataDirectory(), 'assets')
}

export function assetFilePath(record: Pick<AssetRecord, 'sha256' | 'ext'>): string {
  return join(assetsRoot(), record.sha256.slice(0, 2), `${record.sha256}.${record.ext}`)
}

interface DetectedImage {
  mime: string
  ext: string
}

export function detectImageType(buffer: Buffer, originalName?: string | null): DetectedImage | null {
  if (!buffer || buffer.length < 4) return null
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return { mime: 'image/png', ext: 'png' }
  }
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mime: 'image/jpeg', ext: 'jpg' }
  }
  if (buffer.subarray(0, 6).toString('ascii') === 'GIF87a' || buffer.subarray(0, 6).toString('ascii') === 'GIF89a') {
    return { mime: 'image/gif', ext: 'gif' }
  }
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { mime: 'image/webp', ext: 'webp' }
  }
  if (buffer[0] === 0x42 && buffer[1] === 0x4d) {
    return { mime: 'image/bmp', ext: 'bmp' }
  }
  const ext = (originalName ? extname(originalName) : '').toLowerCase()
  if (ext === '.svg') return null
  return null
}

function rowToAsset(row: any): AssetRecord {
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

export function getAsset(id: string): AssetRecord | null {
  const row = getDatabase().prepare('SELECT * FROM assets WHERE id = ?').get(id) as any
  return row ? rowToAsset(row) : null
}

export function saveImageBuffer(
  buffer: Buffer,
  originalName?: string | null,
  sourceUrl?: string | null
): AssetRecord {
  const detected = detectImageType(buffer, originalName)
  if (!detected) {
    throw new Error('仅支持 PNG、JPG、GIF、WebP、BMP 图片（不支持 SVG）')
  }
  const sha256 = createHash('sha256').update(buffer).digest('hex')
  const existing = getDatabase().prepare('SELECT * FROM assets WHERE sha256 = ?').get(sha256) as any
  if (existing) return rowToAsset(existing)

  const id = `a_${randomUUID().replace(/-/g, '').slice(0, 16)}`
  const record: AssetRecord = {
    id,
    sha256,
    mime: detected.mime,
    ext: detected.ext,
    bytes: buffer.length,
    originalName: originalName ?? null,
    createdAt: Date.now()
  }
  const filePath = assetFilePath(record)
  mkdirSync(join(assetsRoot(), sha256.slice(0, 2)), { recursive: true })
  if (!existsSync(filePath)) writeFileSync(filePath, buffer)
  getDatabase()
    .prepare(
      'INSERT INTO assets(id, sha256, mime, ext, bytes, original_name, source_url, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    )
    .run(id, sha256, record.mime, record.ext, record.bytes, record.originalName, sourceUrl ?? null, record.createdAt)
  return record
}

export function saveImageFile(filePath: string): AssetRecord {
  const buffer = readFileSync(filePath)
  return saveImageBuffer(buffer, filePath.split(/[\\/]/).pop() ?? null, null)
}

export function saveImageBase64(base64: string, originalName?: string): AssetRecord {
  const cleaned = base64.replace(/^data:[^;]+;base64,/, '')
  const buffer = Buffer.from(cleaned, 'base64')
  return saveImageBuffer(buffer, originalName ?? null, null)
}

export function ensureAssetFileCopy(record: { sha256: string; ext: string }, buffer: Buffer): string {
  const filePath = join(assetsRoot(), record.sha256.slice(0, 2), `${record.sha256}.${record.ext}`)
  mkdirSync(join(assetsRoot(), record.sha256.slice(0, 2)), { recursive: true })
  if (!existsSync(filePath)) writeFileSync(filePath, buffer)
  return filePath
}


