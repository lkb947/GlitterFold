import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createServer, type Server } from 'node:http'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { AddressInfo } from 'node:net'
import {
  closeDatabase,
  findMubuDoc,
  getDocument,
  initDatabase,
  saveDocument
} from '../src/main/db'
import { assetFilePath, getAsset } from '../src/main/assets'
import {
  cancelMubuJob,
  cleanupImportCache,
  detectMubu,
  fetchMubuTree,
  getImportJob,
  pauseMubuJob,
  resumeMubuJob,
  retryFailedItems,
  startMubuImport
} from '../src/main/importers/mubuImporter'
import { clearWebSession } from '../src/main/importers/mubuWebLogin'
import {
  getOutlineBody,
  getOutlineChildren,
  nodeLabel,
  plainTextFromInline
} from '../src/shared/outline'
import type { ImportJobView } from '../src/shared/types'

const onePixelPng = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=',
  'base64'
)

let root = ''
let server: Server
let base = ''
let rejectAuth = false
let failDoc2 = false
let delayDoc1 = 0

const originalMubuRoot = process.env.MUBU_DATA_ROOT
const originalApiBase = process.env.GF_MUBU_API_BASE

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function waitForJob(id: string, predicate: (job: ImportJobView) => boolean, timeoutMs = 8000): Promise<ImportJobView> {
  const start = Date.now()
  let last: ImportJobView | null = null
  while (Date.now() - start < timeoutMs) {
    last = getImportJob(id)
    if (last && predicate(last)) return last
    await sleep(50)
  }
  throw new Error(`等待导入任务超时：${last ? `${last.status} ${last.processed}/${last.total} failed=${last.failed}` : 'null'}`)
}

function postJson(res: any, code: number, data: unknown, status = 200): void {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ code, data }))
}

function makeDefinition(nodes: any[]): string {
  return JSON.stringify({ nodes })
}

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'jg-importer-'))
  const mubuRoot = join(root, 'mubu')
  const usersDir = join(mubuRoot, '.storage', 'mubu_desktop_app-rxdb-1-users')
  mkdirSync(usersDir, { recursive: true })
  writeFileSync(
    join(usersDir, '000005.ldb'),
    Buffer.from(JSON.stringify({ id: 7, '|u': 'fake-session-token-1234567890', _rev: '2-a', '|i': '测试用户' }))
  )
  process.env.MUBU_DATA_ROOT = mubuRoot
  await initDatabase(join(root, 'data'))

  server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk as Buffer)
    const raw = Buffer.concat(chunks).toString('utf8')
    const url = req.url || '/'
    if (url === '/img/pixel.png') {
      res.writeHead(200, { 'content-type': 'image/png' })
      res.end(onePixelPng)
      return
    }
    if (url === '/fail-then-ok') {
      res.writeHead(500)
      res.end('error')
      return
    }
    const body = raw ? JSON.parse(raw) : {}
    if (rejectAuth) {
      postJson(res, 401, null, 401)
      return
    }
    if (url.endsWith('/user/info')) {
      postJson(res, 0, { user: { name: '测试用户' } })
      return
    }
    if (url.endsWith('/list/get')) {
      if (String(body.folderId) === '0') {
        postJson(res, 0, {
          folders: [{ id: 'f1', name: '工作', folderId: '0' }],
          documents: [{ id: 'd_root', name: '根文档', folderId: '0' }]
        })
      } else if (String(body.folderId) === 'f1') {
        postJson(res, 0, {
          folders: [],
          documents: [
            { id: 'd1', name: '子文档', folderId: 'f1' },
            { id: 'd2', name: '第二篇', folderId: 'f1' }
          ]
        })
      } else {
        postJson(res, 0, { folders: [], documents: [] })
      }
      return
    }
    if (url.endsWith('/document/get')) {
      const docId = String(body.docId)
      if (docId === 'd_root') {
        postJson(res, 0, {
          name: '根文档',
          baseVersion: 1,
          definition: makeDefinition([
            { id: 'root', text: '根文档', children: [{ id: 'r1', text: '根内容' }] }
          ])
        })
        return
      }
      if (docId === 'd1') {
        if (delayDoc1) await sleep(delayDoc1)
        postJson(res, 0, {
          name: '子文档',
          baseVersion: 4,
          definition: makeDefinition([
            {
              id: 'root',
              text: '子文档',
              children: [
                { id: 'n1', text: '<span class="bold">第一条</span>', note: '原始备注', taskStatus: 2 },
                { id: 'n2', text: `<img src="${base}/img/pixel.png">` }
              ]
            }
          ])
        })
        return
      }
      if (docId === 'd2') {
        if (failDoc2) {
          postJson(res, 17, null)
          return
        }
        postJson(res, 0, {
          name: '第二篇',
          baseVersion: 2,
          definition: makeDefinition([
            { id: 'root', text: '第二篇', children: [{ id: 'm1', text: '第二篇内容' }] }
          ])
        })
        return
      }
      postJson(res, 17, null)
      return
    }
    postJson(res, 17, null)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  process.env.GF_MUBU_API_BASE = base
})

afterAll(async () => {
  clearWebSession()
  await new Promise<void>((resolve) => server.close(() => resolve()))
  closeDatabase()
  if (originalMubuRoot === undefined) delete process.env.MUBU_DATA_ROOT
  else process.env.MUBU_DATA_ROOT = originalMubuRoot
  if (originalApiBase === undefined) delete process.env.GF_MUBU_API_BASE
  else process.env.GF_MUBU_API_BASE = originalApiBase
  rmSync(root, { recursive: true, force: true })
})

describe('幕布导入任务编排', () => {
  it('检测登录态并读取目录树', async () => {
    const detected = await detectMubu()
    expect(detected).toMatchObject({ available: true, accountName: '测试用户' })
    const tree = await fetchMubuTree()
    expect(tree.accountName).toBe('测试用户')
    expect(tree.folderCount).toBe(1)
    expect(tree.docCount).toBe(3)
    const folder = tree.entries.find((e) => e.kind === 'folder')
    expect(folder?.name).toBe('工作')
    expect(folder?.children?.map((c) => c.name)).toEqual(['子文档', '第二篇'])
  })

  it('按原目录结构导入，保留层级、备注、待办并本地化图片', async () => {
    const job = await startMubuImport({
      selectedFolderIds: ['f1'],
      selectedDocIds: ['d_root'],
      targetFolderName: '幕布导入'
    })
    const done = await waitForJob(job.id, (j) => j.status === 'completed' || j.status === 'failed')
    expect(done.status).toBe('completed')
    expect(done).toMatchObject({ total: 3, succeeded: 3, skipped: 0, failed: 0 })
    expect(done.targetFolderName).toBe('幕布导入')

    const d1 = await findMubuDoc('d1')
    expect(d1?.title).toBe('子文档')
    expect(d1?.folderId).not.toBe(done.targetFolderId)
    expect(d1?.folderId).toBeTruthy()
    const doc = (await getDocument(d1!.id, false))!
    // id=root 的根节点作为文档标题被剥离，剩余顶层即原根节点的子节点
    const nodes = doc.content.content ?? []
    expect(nodes).toHaveLength(2)
    expect(doc.title).toBe('子文档')
    expect(nodeLabel(nodes[0])).toBe('第一条')
    expect(nodes[0].attrs).toMatchObject({ note: '原始备注', checked: true })
    const imageNode = nodes[1]
    expect(imageNode.attrs?.kind).toBe('image')
    const assetId = getOutlineBody(imageNode)?.attrs?.assetId as string
    expect(assetId).toBeTruthy()
    const asset = await getAsset(assetId)
    expect(asset?.mime).toBe('image/png')
    expect(existsSync(assetFilePath(asset!))).toBe(true)

    const rootDoc = await findMubuDoc('d_root')
    expect(rootDoc?.folderId).toBe(done.targetFolderId)
  })

  it('重复导入跳过已存在文档，不覆盖本地编辑', async () => {
    const existing = (await findMubuDoc('d1'))!
    const doc = (await getDocument(existing.id, false))!
    const edited = {
      ...doc.content,
      content: [
        {
          type: 'outlineNode',
          attrs: { id: 'local', note: '', folded: false, checked: null, kind: 'text', mubuId: null },
          content: [{ type: 'outlineBody', content: [{ type: 'text', text: '我在拾光折里改过' }] }]
        }
      ]
    }
    await saveDocument(existing.id, edited, '本地改过的标题')

    const job = await startMubuImport({
      selectedFolderIds: ['f1'],
      selectedDocIds: ['d_root'],
      targetFolderName: '幕布导入'
    })
    const done = await waitForJob(job.id, (j) => j.status === 'completed' || j.status === 'failed')
    expect(done).toMatchObject({ total: 3, succeeded: 0, skipped: 3, failed: 0 })
    expect(done.targetFolderName).toBe('幕布导入 (2)')
    const after = (await getDocument(existing.id, false))!
    expect(after.title).toBe('本地改过的标题')
    expect(plainTextFromInline(getOutlineBody(after.content.content![0])?.content)).toBe('我在拾光折里改过')
  })

  it('副本模式允许再次导入同一篇文档', async () => {
    const before = await findMubuDoc('d2')
    const job = await startMubuImport({
      selectedFolderIds: [],
      selectedDocIds: ['d2'],
      targetFolderName: '副本导入',
      asCopy: true
    })
    const done = await waitForJob(job.id, (j) => j.status === 'completed' || j.status === 'failed')
    expect(done).toMatchObject({ total: 1, succeeded: 1, skipped: 0, failed: 0 })
    const localId = done.items[0].localDocId!
    const copy = (await getDocument(localId, false))!
    expect(copy.mubuDocId).toBeNull()
    expect(copy.title).toBe('第二篇')
    // 副本在镜像出来的「工作」文件夹中
    expect(copy.folderId).not.toBe(done.targetFolderId)
    expect(copy.folderId).toBeTruthy()
    expect(before?.id).not.toBe(localId)
  })

  it('单篇失败不影响其他文档，重试失败项可补齐', async () => {
    failDoc2 = true
    const job = await startMubuImport({
      selectedFolderIds: [],
      selectedDocIds: ['d1', 'd2'],
      targetFolderName: '重试测试',
      asCopy: true
    })
    const failedJob = await waitForJob(job.id, (j) => j.status === 'completed' || j.status === 'failed')
    expect(failedJob).toMatchObject({ total: 2, succeeded: 1, failed: 1 })
    const badItem = failedJob.items.find((i) => i.status === 'failed')!
    expect(badItem.error).toContain('code=17')

    failDoc2 = false
    await retryFailedItems(job.id)
    const retried = await waitForJob(job.id, (j) => j.status === 'completed' && j.failed === 0)
    expect(retried).toMatchObject({ total: 2, succeeded: 2, failed: 0 })
  })

  it('支持暂停、继续与停止', async () => {
    delayDoc1 = 400
    const job = await startMubuImport({
      selectedFolderIds: ['f1'],
      selectedDocIds: [],
      targetFolderName: '暂停测试',
      asCopy: true
    })
    await sleep(40)
    await pauseMubuJob(job.id)
    const paused = await waitForJob(job.id, (j) => j.status === 'paused', 5000)
    expect(paused.processed).toBeLessThan(2)

    await resumeMubuJob(job.id)
    const done = await waitForJob(job.id, (j) => j.status === 'completed', 8000)
    expect(done).toMatchObject({ total: 2, succeeded: 2 })
    delayDoc1 = 0

    // 停止任务：保留已完成项，未开始的项可之后继续
    delayDoc1 = 300
    const job2 = await startMubuImport({
      selectedFolderIds: ['f1'],
      selectedDocIds: [],
      targetFolderName: '停止测试',
      asCopy: true
    })
    await sleep(30)
    await cancelMubuJob(job2.id)
    const canceled = await waitForJob(job2.id, (j) => j.status === 'canceled', 5000)
    expect(canceled.succeeded).toBeLessThan(2)
    delayDoc1 = 0
    await resumeMubuJob(job2.id)
    const resumed = await waitForJob(job2.id, (j) => j.status === 'completed', 8000)
    expect(resumed).toMatchObject({ total: 2, succeeded: 2, failed: 0 })
  })

  it('登录态失效时给出可恢复的错误', async () => {
    rejectAuth = true
    const detected = await detectMubu()
    expect(detected.available).toBe(false)
    expect(detected.reason).toContain('登录')
    rejectAuth = false
    cleanupImportCache()
  })
})
