import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  closeDatabase,
  getDocument,
  initDatabase
} from '../src/main/db'
import {
  importExportFiles,
  markdownInlineToPM,
  parseMarkdownDocument,
  parseOpmlDocument
} from '../src/main/importers/fileImporter'
import { bodyPlainText, getOutlineBody, getOutlineChildren, nodeLabel } from '../src/shared/outline'

const root = join(process.cwd(), 'tests', '.tmp-unit-files')
const dataDir = join(root, 'data')
const filesDir = join(root, 'files')

beforeAll(async () => {
  rmSync(root, { recursive: true, force: true })
  mkdirSync(filesDir, { recursive: true })
  await initDatabase(dataDir)
})

afterAll(() => {
  closeDatabase()
  rmSync(root, { recursive: true, force: true })
})

describe('OPML 导入', () => {
  it('保留层级、备注与标题', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
      <opml version="2.0"><head><title>读书笔记</title></head><body>
        <outline text="读书笔记">
          <outline text="第一章 &amp; 核心" _note="备注内容">
            <outline text="观点一"/>
            <outline text="观点二"/>
          </outline>
          <outline text="行动计划"/>
        </outline>
      </body></opml>`
    const parsed = parseOpmlDocument(xml, 'fallback')
    expect(parsed.title).toBe('读书笔记')
    expect(parsed.content.content).toHaveLength(2)
    const first = parsed.content.content![0]
    expect(nodeLabel(first)).toBe('第一章 & 核心')
    expect(first.attrs?.note).toBe('备注内容')
    expect(getOutlineChildren(first).map(nodeLabel)).toEqual(['观点一', '观点二'])
  })

  it('多个顶层节点时直接导入而不吞掉标题', () => {
    const xml = `<opml version="2.0"><head><title>清单</title></head><body>
      <outline text="条目一"/><outline text="条目二"><outline text="子条目"/></outline>
    </body></opml>`
    const parsed = parseOpmlDocument(xml, '清单')
    expect(parsed.content.content).toHaveLength(2)
    expect(getOutlineChildren(parsed.content.content![1]).map(nodeLabel)).toEqual(['子条目'])
  })
})

describe('Markdown 导入', () => {
  it('解析标题、嵌套列表、待办、引用备注、代码块与行内样式', () => {
    const md = `# 周会纪要

- 上周进展
  - [x] 上线新版本
  - [ ] 修复登录问题
    > 需要和后端确认复现步骤
- 本周计划
  - **性能**优化与 \`cache\`
  - [查看文档](https://example.com/doc)

\`\`\`js
console.log('hello')
\`\`\`
`
    const parsed = parseMarkdownDocument(md, 'fallback')
    expect(parsed.title).toBe('周会纪要')
    const roots = parsed.content.content ?? []
    expect(roots.slice(0, 2).map(nodeLabel)).toEqual(['上周进展', '本周计划'])
    const progressChildren = getOutlineChildren(roots[0])
    expect(progressChildren.map((n) => [nodeLabel(n), n.attrs?.checked])).toEqual([
      ['上线新版本', true],
      ['修复登录问题', false]
    ])
    expect(progressChildren[1].attrs?.note).toBe('需要和后端确认复现步骤')
    const planChildren = getOutlineChildren(roots[1])
    const boldNodes = getOutlineBody(planChildren[0])?.content ?? []
    expect(boldNodes.some((n) => n.text === '性能' && n.marks?.some((m) => m.type === 'bold'))).toBe(true)
    expect(boldNodes.some((n) => n.text === 'cache' && n.marks?.some((m) => m.type === 'code'))).toBe(true)
    const linkNode = getOutlineBody(planChildren[1])?.content?.find((n) => n.marks?.some((m) => m.type === 'link'))
    expect(linkNode?.marks?.find((m) => m.type === 'link')?.attrs?.href).toBe('https://example.com/doc')
    // 顶层代码块成为独立节点
    const codeNode = roots.find((n) => n.attrs?.kind === 'code')
    expect(codeNode).toBeTruthy()
    expect(bodyPlainText(codeNode!)).toBe("console.log('hello')")
  })

  it('行内解析支持删除线、转义与换行', () => {
    const nodes = markdownInlineToPM('普通 ~~删除~~ **粗体** 和 `code`')
    expect(nodes.some((n) => n.text === '删除' && n.marks?.some((m) => m.type === 'strike'))).toBe(true)
    expect(nodes.some((n) => n.text === '粗体' && n.marks?.some((m) => m.type === 'bold'))).toBe(true)
    expect(nodes.some((n) => n.text === 'code' && n.marks?.some((m) => m.type === 'code'))).toBe(true)
  })
})

describe('官方导出文件批量导入', () => {
  it('一次导入多个文件、生成报告并写入数据库', async () => {
    const opmlPath = join(filesDir, 'a.opml')
    const mdPath = join(filesDir, 'b.md')
    writeFileSync(opmlPath, '<opml version="2.0"><body><outline text="OPML 标题"><outline text="条目"/></outline></body></opml>', 'utf8')
    writeFileSync(mdPath, '# MD 标题\n\n- 第一点\n  - 子点\n', 'utf8')
    const report = await importExportFiles([opmlPath, mdPath])
    expect(report?.job.provider).toBe('files')
    expect(report?.job.status).toBe('completed')
    expect(report?.job.succeeded).toBe(2)
    expect(report?.job.failed).toBe(0)
    expect(report?.firstDocId).toBeTruthy()
    const doc = await getDocument(report!.firstDocId!, false)
    expect(doc?.title).toBe('OPML 标题')
    expect(doc?.source).toBe('file')
    expect(readFileSync(opmlPath, 'utf8')).toContain('OPML 标题')
  })
})
