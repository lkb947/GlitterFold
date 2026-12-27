import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import AdmZip from 'adm-zip'
import {
  backupAssetPath,
  readBackupZip,
  restoreBackupFromZip,
  validateBackupManifest,
  zipBackup
} from '../src/core/backup'
import { collectBackupManifest } from '../src/core/backup'
import { closeDatabase, createDocument, getDocument, getRepo, initDatabase, saveDocument } from '../src/main/db'
import { assetFilePath, ensureAssetFileCopy, getAsset, saveImageBuffer } from '../src/main/assets'
import { exportDocumentToMarkdown } from '../src/core/exportDoc'
import { makeImageOutline, makeTextOutline } from '../src/shared/outline'

const root = join(process.cwd(), 'tests', '.tmp-unit-core-backup')
const dataDir = join(root, 'data')
const onePixelPng = new Uint8Array(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=',
    'base64'
  )
)

beforeAll(async () => {
  rmSync(root, { recursive: true, force: true })
  mkdirSync(dataDir, { recursive: true })
  await initDatabase(dataDir)
})

afterAll(() => {
  closeDatabase()
  rmSync(root, { recursive: true, force: true })
})

describe('core backup', () => {
  it('zipBackup 产物可被 AdmZip 读取且结构与旧版一致', async () => {
    const asset = await saveImageBuffer(onePixelPng, 'pixel.png')
    const doc = await createDocument(null, '核心备份文档')
    await saveDocument(
      doc.id,
      { type: 'doc', content: [makeTextOutline('正文', {}, [makeImageOutline({ assetId: asset.id })])] },
      '核心备份文档'
    )

    const manifest = await collectBackupManifest(getRepo(), '1.1.0')
    expect(manifest.format).toBe('glitterfold-backup')
    expect(manifest.version).toBe(2)
    expect(manifest.tables.documents).toHaveLength(1)
    expect(manifest.tables.assets).toHaveLength(1)

    const bytes = zipBackup(manifest, [
      { name: backupAssetPath({ sha256: asset.sha256, ext: asset.ext }), bytes: onePixelPng }
    ])
    const zipPath = join(root, 'core-backup.zip')
    writeFileSync(zipPath, bytes)

    // 旧版桌面/其他工具用 AdmZip 能正常解析
    const adm = new AdmZip(zipPath)
    const parsedManifest = JSON.parse(adm.readAsText('manifest.json'))
    expect(parsedManifest.format).toBe('glitterfold-backup')
    expect(parsedManifest.version).toBe(2)
    expect(adm.getEntry(`assets/${asset.sha256}.${asset.ext}`)).toBeTruthy()

    // 新代码读回
    const read = readBackupZip(new Uint8Array(readFileSync(zipPath)))
    expect(validateBackupManifest(read.manifest).documents).toHaveLength(1)
    expect(read.assetFiles.has(`assets/${asset.sha256}.${asset.ext}`)).toBe(true)
  })

  it('旧版 AdmZip 生成的备份 zip 可被 core 读取并恢复', async () => {
    const legacyAssetSha = 'a'.repeat(64)
    const legacyManifest = {
      format: 'glitterfold-backup',
      version: 2,
      exportedAt: new Date().toISOString(),
      appVersion: '1.0.0',
      tables: {
        folders: [
          { id: 'f_legacy', name: '旧文件夹', parent_id: null, sort_order: 0, created_at: 1, updated_at: 1, deleted_at: null, trash_root_id: null }
        ],
        documents: [
          {
            id: 'd_legacy',
            folder_id: 'f_legacy',
            title: '旧备份文档',
            content_json: JSON.stringify({
              type: 'doc',
              content: [makeTextOutline('旧内容', {}, [makeImageOutline({ assetId: 'a_legacy' })])]
            }),
            favorite: 0,
            created_at: 1,
            updated_at: 2,
            deleted_at: null,
            trash_root_id: null,
            last_opened_at: null,
            source: 'local',
            mubu_doc_id: null,
            mubu_version: null,
            imported_at: null,
            node_count: 2,
            kind: 'note',
            diary_date: null,
            diary_group: null,
            tags_json: '[]',
            ediary_id: null
          }
        ],
        assets: [
          {
            id: 'a_legacy',
            sha256: legacyAssetSha,
            mime: 'image/png',
            ext: 'png',
            bytes: onePixelPng.length,
            original_name: 'pixel.png',
            source_url: null,
            created_at: 1
          }
        ]
      }
    }

    const adm = new AdmZip()
    adm.addFile('manifest.json', Buffer.from(JSON.stringify(legacyManifest, null, 2), 'utf8'))
    adm.addFile(`assets/${legacyAssetSha}.png`, Buffer.from(onePixelPng))
    const legacyPath = join(root, 'legacy-admzip.zip')
    adm.writeZip(legacyPath)

    const restored = await restoreBackupFromZip(new Uint8Array(readFileSync(legacyPath)), {
      repo: getRepo(),
      saveAsset: async (asset, bytes) => {
        await ensureAssetFileCopy({ sha256: String(asset.sha256), ext: String(asset.ext) }, bytes)
      },
      backupCurrent: async () => {}
    })
    expect(restored.documents).toHaveLength(1)

    const doc = await getDocument('d_legacy', false)
    expect(doc?.title).toBe('旧备份文档')
    expect(doc?.folderId).toBe('f_legacy')
    const asset = await getAsset('a_legacy')
    expect(asset?.sha256).toBe(legacyAssetSha)
    expect(existsSync(assetFilePath(asset!))).toBe(true)

    const md = exportDocumentToMarkdown(doc!, '旧备份文档', (id) => (id === 'a_legacy' ? 'x.png' : null))
    expect(md).toContain('![图片](x.png)')
  })
})
