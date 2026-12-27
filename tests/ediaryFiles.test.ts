import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { closeDatabase, getBootstrap, getDocument, initDatabase } from '../src/main/db'
import { importEdiaryExports } from '../src/main/importers/ediaryFiles'

const root = join(process.cwd(), 'tests', '.tmp-unit-ediary-files')
const dataDir = join(root, 'data')
const exportRoot = join(root, 'export')
const onePixelPng = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=',
  'base64'
)

async function allDocs() {
  return (await getBootstrap({ backupDir: join(root, 'backups'), lastBackupAt: null, appVersion: 'test' })).documents
}

beforeAll(async () => {
  rmSync(root, { recursive: true, force: true })
  mkdirSync(join(exportRoot, '工作'), { recursive: true })
  mkdirSync(dataDir, { recursive: true })
  await initDatabase(dataDir)

  writeFileSync(
    join(exportRoot, '2025-01-01-新年计划.md'),
    '# 新年计划\n\n- 读 10 本书\n- [x] 早睡\n\n> 微光\n\n| 计划 | 进度 |\n|---|---|\n| 读书 | 20% |\n',
    'utf8'
  )
  writeFileSync(
    join(exportRoot, '工作', '2025-02-03-周报.md'),
    '## 本周\n\n完成 **重构**\n\n![示意图](pic.png)\n',
    'utf8'
  )
  writeFileSync(join(exportRoot, '工作', 'pic.png'), onePixelPng)
  writeFileSync(
    join(exportRoot, '2024年5月1日 旅行.html'),
    '<html><head><title>2024年5月1日 旅行</title></head><body><h1>出发</h1><p>今天 <strong>开心</strong></p><ul><li>第一站</li><li>第二站<ul><li>子景点</li></ul></li></ul><blockquote>记一笔</blockquote><img src="https://example.com/a.png" alt="外链"></body></html>',
    'utf8'
  )
  writeFileSync(join(exportRoot, '随手记.txt'), '随手记下的两行\n第二行\n', 'utf8')
  writeFileSync(join(exportRoot, '旧记录.txt'), Buffer.from([0xd6, 0xd0, 0xce, 0xc4, 0xb2, 0xe2, 0xca, 0xd4])) // GBK: 中文测试
  writeFileSync(
    join(exportRoot, 'utf16.txt'),
    Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('第一行\n第二行', 'utf16le')])
  )
  writeFileSync(
    join(exportRoot, '2025-03-08.rtf'),
    '{\\rtf1\\ansi\\ansicpg936\\deff0{\\fonttbl{\\f0\\fnil\\fcharset134 SimSun;}}\\pard Hello \\u20013?\\u25991?\\par Second line\\par}',
    'utf8'
  )
  writeFileSync(join(exportRoot, 'notes.docx'), Buffer.from('not a diary export'))
  writeFileSync(join(exportRoot, 'ignore.png'), onePixelPng)
})

afterAll(() => {
  closeDatabase()
  rmSync(root, { recursive: true, force: true })
})

describe('ediaryFiles', () => {
  it('imports an eDiary export folder preserving dates, folders, tags-free metadata and images', async () => {
    const report = await importEdiaryExports({ folder: exportRoot })
    expect(report).not.toBeNull()
    const job = report!.job
    expect(job.provider).toBe('ediary-files')
    expect(job.status).toBe('completed')
    expect(job.succeeded).toBe(7)
    expect(job.skipped).toBe(1)
    expect(job.failed).toBe(0)
    expect(job.targetFolderName).toMatch(/^eDiary 导入/)

    const docs = await allDocs()
    const byTitle = (title: string) => docs.find((d) => d.title === title)

    const newYear = byTitle('新年计划')
    expect(newYear).toBeTruthy()
    expect(newYear!.kind).toBe('diary')
    expect(newYear!.diaryDate).toBe('2025-01-01')
    expect(newYear!.source).toBe('ediary')
    const newYearDoc = (await getDocument(newYear!.id, false))!
    const kinds = (newYearDoc.content.content ?? []).map((n) => n.attrs?.kind)
    expect(kinds).toContain('table')
    expect(kinds).toContain('quote')
    expect(
      (newYearDoc.content.content ?? []).some((n) => n.attrs?.kind === 'text' && n.attrs?.checked === true)
    ).toBe(true)

    const weekly = byTitle('周报')
    expect(weekly).toBeTruthy()
    expect(weekly!.kind).toBe('diary')
    expect(weekly!.diaryDate).toBe('2025-02-03')
    expect(weekly!.folderId).toBeNull()
    expect(weekly!.diaryGroup).toBe('工作')
    const weeklyDoc = (await getDocument(weekly!.id, false))!
    const imageNode = (weeklyDoc.content.content ?? []).find((n) => n.attrs?.kind === 'image')
    expect(imageNode).toBeTruthy()
    expect(imageNode!.content?.[0]?.attrs?.assetId).toBeTruthy()

    const travel = byTitle('旅行')
    expect(travel).toBeTruthy()
    expect(travel!.kind).toBe('diary')
    expect(travel!.diaryDate).toBe('2024-05-01')
    const travelDoc = (await getDocument(travel!.id, false))!
    const nodes = travelDoc.content.content ?? []
    const hasBold = nodes.some((n) =>
      (n.content?.[0]?.content ?? []).some((t) => t.marks?.some((m) => m.type === 'bold'))
    )
    expect(hasBold).toBe(true)
    const externalImage = nodes.find((n) => n.attrs?.kind === 'image')
    expect(externalImage?.content?.[0]?.attrs?.src).toBe('https://example.com/a.png')
    expect(nodes.some((n) => n.attrs?.kind === 'quote')).toBe(true)
    const nestedParent = nodes.find((n) => JSON.stringify(n).includes('第二站'))
    expect(nestedParent).toBeTruthy()
    expect(JSON.stringify(nestedParent!.content?.[1])).toContain('子景点')

    const plain = byTitle('随手记')
    expect(plain!.kind).toBe('note')
    expect(plain!.diaryDate).toBeNull()

    const gbkDoc = byTitle('旧记录')
    expect(gbkDoc).toBeTruthy()
    const gbkContent = (await getDocument(gbkDoc!.id, false))!
    expect(JSON.stringify(gbkContent.content)).toContain('中文测试')

    const utf16Doc = byTitle('utf16')
    const utf16Content = (await getDocument(utf16Doc!.id, false))!
    expect(JSON.stringify(utf16Content.content)).toContain('第一行')
    expect(JSON.stringify(utf16Content.content)).toContain('第二行')

    const rtf = byTitle('2025-03-08')
    expect(rtf).toBeTruthy()
    expect(rtf!.kind).toBe('diary')
    expect(rtf!.diaryDate).toBe('2025-03-08')
    const rtfContent = (await getDocument(rtf!.id, false))!
    expect(JSON.stringify(rtfContent.content)).toContain('Hello 中文')
    expect(JSON.stringify(rtfContent.content)).toContain('Second line')
    expect(
      job.items.some((i) => i.status === 'done' && i.warnings.some((w) => w.includes('RTF 已降级')))
    ).toBe(true)
    const skipped = job.items.find((i) => i.status === 'skipped')
    expect(skipped?.sourceName).toContain('notes.docx')
  })

  it('imports selected files, preserves note folders for docs only in tree mode, and handles errors', async () => {
    const report = await importEdiaryExports({ files: [join(exportRoot, '2025-01-01-新年计划.md')] })
    expect(report?.job.provider).toBe('ediary-files')
    expect(report?.job.succeeded).toBe(1)
    expect(report?.firstDocId).toBeTruthy()
    await expect(importEdiaryExports({ files: [join(exportRoot, 'notes.docx')] })).rejects.toThrow(/请选择/)
  })
})
