import type { AssetRecord } from '../shared/types'
import type { WorkspaceRepo } from './repo'
import { randomId } from './sqlDriver'

export function assetRelativePath(record: Pick<AssetRecord, 'sha256' | 'ext'>): string {
  return `assets/${record.sha256.slice(0, 2)}/${record.sha256}.${record.ext}`
}

export interface AssetFileStore {
  read(record: Pick<AssetRecord, 'sha256' | 'ext'>): Promise<Uint8Array | null>
  /** 幂等写入：目标已存在时不重复写 */
  write(record: Pick<AssetRecord, 'sha256' | 'ext'>, bytes: Uint8Array): Promise<void>
}

export interface AssetServiceDeps {
  repo: WorkspaceRepo
  store: AssetFileStore
  sha256(bytes: Uint8Array): Promise<string>
}

export interface DetectedImage {
  mime: string
  ext: string
}

function ascii(bytes: Uint8Array, start: number, end: number): string {
  let out = ''
  for (let i = start; i < end; i += 1) out += String.fromCharCode(bytes[i])
  return out
}

export function detectImageType(bytes: Uint8Array, originalName?: string | null): DetectedImage | null {
  if (!bytes || bytes.length < 4) return null
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return { mime: 'image/png', ext: 'png' }
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mime: 'image/jpeg', ext: 'jpg' }
  }
  if (ascii(bytes, 0, 6) === 'GIF87a' || ascii(bytes, 0, 6) === 'GIF89a') {
    return { mime: 'image/gif', ext: 'gif' }
  }
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') {
    return { mime: 'image/webp', ext: 'webp' }
  }
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return { mime: 'image/bmp', ext: 'bmp' }
  }
  void originalName
  return null
}

export class AssetService {
  constructor(private readonly deps: AssetServiceDeps) {}

  async getAsset(id: string): Promise<AssetRecord | null> {
    return this.deps.repo.getAssetRecord(id)
  }

  async readAssetBytes(record: Pick<AssetRecord, 'sha256' | 'ext'>): Promise<Uint8Array | null> {
    return this.deps.store.read(record)
  }

  async saveImageBuffer(bytes: Uint8Array, originalName?: string | null, sourceUrl?: string | null): Promise<AssetRecord> {
    const detected = detectImageType(bytes, originalName)
    if (!detected) {
      throw new Error('仅支持 PNG、JPG、GIF、WebP、BMP 图片（不支持 SVG）')
    }
    const sha256 = await this.deps.sha256(bytes)
    const existing = await this.deps.repo.findAssetBySha(sha256)
    if (existing) return existing

    const record: AssetRecord = {
      id: randomId('a'),
      sha256,
      mime: detected.mime,
      ext: detected.ext,
      bytes: bytes.length,
      originalName: originalName ?? null,
      createdAt: Date.now()
    }
    await this.deps.store.write(record, bytes)
    await this.deps.repo.insertAssetRecord(record, sourceUrl ?? null)
    return record
  }

  async ensureAssetFileCopy(record: Pick<AssetRecord, 'sha256' | 'ext'>, bytes: Uint8Array): Promise<void> {
    await this.deps.store.write(record, bytes)
  }
}
