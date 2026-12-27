import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { basename, normalize } from 'node:path'
import type {
  EdiaryEntry,
  EdiaryOpenParams,
  EdiaryStartParams,
  EdiaryTree,
  ImportJobStatus,
  ImportJobView
} from '../../shared/types'
import { createFolder, findEdiaryDoc, getDatabase, insertDocument } from '../db'
import { EdiaryMcpClient, EdiaryMcpError, closeAllEdiaryClients } from './ediaryMcp'
import { convertEdiaryArticle, dateKeyFromEdiaryTime, type EdiaryArticleDetail } from './ediaryConvert'
import { uniqueRootFolderName } from './fileImporter'
import { getImportJob, getLatestImportJob } from './mubuImporter'

interface RawDiaryBrief {
  id: string
  title?: string
  parent_id?: string
  is_folder?: boolean
  format?: string
  date_time?: string
  create_date_time?: string
  modify_date_time?: string
  word_count?: number
  deleted?: boolean
  tag_ids?: string[]
}

interface RawDocBrief {
  id: string
  title?: string
  parent_id?: string
  is_folder?: boolean
  format?: string
  create_date_time?: string
  modify_date_time?: string
  word_count?: number
  deleted?: boolean
  tag_ids?: string[]
}

type RawEntry = RawDiaryBrief | RawDocBrief

interface TagDto {
  id: string
  name: string
  article_count?: number
}

interface EdiaryLibrary {
  info: {
    file?: string
    guid?: string
    size?: number
    encrypted?: boolean
    read_only?: boolean
    diary_count?: number
    doc_count?: number
  }
  diaries: RawDiaryBrief[]
  docs: RawDocBrief[]
  diaryTags: Map<string, string>
  docTags: Map<string, string>
}

interface ActiveJob {
  id: string
  canceled: boolean
  paused: boolean
  client: EdiaryMcpClient | null
}

const activeJobs = new Map<string, ActiveJob>()
const jobPasswords = new Map<string, string>()

function validateParams(params: { exePath?: string; edfPath?: string }): { exePath: string; edfPath: string } {
  const exePath = String(params.exePath ?? '').trim()
  const edfPath = String(params.edfPath ?? '').trim()
  if (!exePath) throw new Error('请先选择 eDiary 程序（eDiary.exe）')
  if (!edfPath) throw new Error('请先选择 eDiary 日记本（.edf）')
  if (!existsSync(exePath)) throw new Error('eDiary 程序不存在，请重新选择')
  if (!existsSync(edfPath)) throw new Error('eDiary 日记本文件不存在，请重新选择')
  return { exePath, edfPath }
}

function fileKeyFor(info: { guid?: string } | null | undefined, edfPath: string): string {
  const guid = info?.guid ? String(info.guid).trim() : ''
  if (guid) return guid
  return createHash('sha1').update(normalize(edfPath).toLowerCase()).digest('hex').slice(0, 24)
}

async function listAllPages<T>(
  client: EdiaryMcpClient,
  tool: string,
  key: string,
  extra: Record<string, unknown> = {},
  pageSize = 500
): Promise<T[]> {
  const out: T[] = []
  let offset = 0
  for (let page = 0; page < 4000; page += 1) {
    const res = await client.callTool<any>(tool, { ...extra, limit: pageSize, offset })
    const items: T[] = Array.isArray(res?.[key]) ? (res[key] as T[]) : []
    out.push(...items)
    const total = typeof res?.total === 'number' ? res.total : null
    const hasMore = res?.has_more
    offset += items.length
    if (!items.length) break
    if (hasMore === false) break
    if (total != null && out.length >= total) break
  }
  return out
}

async function readLibrary(client: EdiaryMcpClient): Promise<EdiaryLibrary> {
  const info = await client.callTool<any>('ediary_file_info', {})
  const diaries = await listAllPages<RawDiaryBrief>(client, 'ediary_diary_list', 'diaries')
  const docs = await listAllPages<RawDocBrief>(client, 'ediary_doc_list', 'docs')
  const diaryTagRows = await listAllPages<TagDto>(client, 'ediary_tag_list', 'tags', { type: 'diary' })
  const docTagRows = await listAllPages<TagDto>(client, 'ediary_tag_list', 'tags', { type: 'doc' })
  return {
    info: info ?? {},
    diaries: diaries.filter((d) => !d.deleted),
    docs: docs.filter((d) => !d.deleted),
    diaryTags: new Map(diaryTagRows.map((t) => [t.id, t.name])),
    docTags: new Map(docTagRows.map((t) => [t.id, t.name]))
  }
}

async function withEdiarySession<T>(
  opts: { exePath: string; edfPath: string; password?: string },
  fn: (client: EdiaryMcpClient) => Promise<T>
): Promise<T> {
  const client = new EdiaryMcpClient({ exePath: opts.exePath, password: opts.password })
  try {
    await client.connect()
    await client.callTool('ediary_file_open', {
      file: opts.edfPath,
      ...(opts.password ? { password: opts.password } : {})
    })
    return await fn(client)
  } catch (err) {
    if (err instanceof EdiaryMcpError) throw err
    throw new EdiaryMcpError(err instanceof Error ? err.message : String(err))
  } finally {
    try {
      if (client.isAlive()) await client.callTool('ediary_file_close', {}, 5000)
    } catch {
      // ignore close failure
    }
    client.close()
  }
}

function buildTree(lib: EdiaryLibrary): { entries: EdiaryEntry[]; diaryCount: number; docCount: number } {
  const nodes = new Map<string, EdiaryEntry>()
  const order: string[] = []
  const parentOf = new Map<string, string>()
  const add = (entry: EdiaryEntry, parentId: string | undefined): void => {
    nodes.set(entry.id, entry)
    order.push(entry.id)
    parentOf.set(entry.id, parentId ? String(parentId) : '')
  }
  for (const d of lib.diaries) {
    if (d.is_folder) {
      add({ kind: 'folder', id: d.id, name: (d.title || '未命名分组').trim() || '未命名分组', children: [] }, d.parent_id)
    } else {
      add(
        {
          kind: 'diary',
          id: d.id,
          name: (d.title || '未命名日记').trim() || '未命名日记',
          date: dateKeyFromEdiaryTime(d.date_time),
          tags: (d.tag_ids ?? []).map((id) => lib.diaryTags.get(id)).filter((t): t is string => Boolean(t)),
          format: d.format ?? null
        },
        d.parent_id
      )
    }
  }
  for (const d of lib.docs) {
    if (d.is_folder) {
      add({ kind: 'folder', id: d.id, name: (d.title || '未命名分组').trim() || '未命名分组', children: [] }, d.parent_id)
    } else {
      add(
        {
          kind: 'doc',
          id: d.id,
          name: (d.title || '未命名文档').trim() || '未命名文档',
          date: null,
          tags: (d.tag_ids ?? []).map((id) => lib.docTags.get(id)).filter((t): t is string => Boolean(t)),
          format: d.format ?? null
        },
        d.parent_id
      )
    }
  }
  const roots: EdiaryEntry[] = []
  for (const id of order) {
    const node = nodes.get(id) as EdiaryEntry
    const pid = parentOf.get(id) || ''
    const parent = pid ? nodes.get(pid) : null
    if (parent && parent.kind === 'folder') {
      parent.children = parent.children ?? []
      parent.children.push(node)
    } else {
      roots.push(node)
    }
  }
  const sortTree = (list: EdiaryEntry[]): void => {
    list.sort((a, b) => (a.kind === 'folder' ? 0 : 1) - (b.kind === 'folder' ? 0 : 1))
    for (const entry of list) {
      if (entry.children && entry.children.length) sortTree(entry.children)
    }
  }
  sortTree(roots)
  let diaryCount = 0
  let docCount = 0
  for (const node of nodes.values()) {
    if (node.kind === 'diary') diaryCount += 1
    else if (node.kind === 'doc') docCount += 1
  }
  return { entries: roots, diaryCount, docCount }
}

export async function fetchEdiaryTree(params: EdiaryOpenParams): Promise<EdiaryTree> {
  const { exePath, edfPath } = validateParams(params)
  const password = params.password || undefined
  return withEdiarySession({ exePath, edfPath, password }, async (client) => {
    const lib = await readLibrary(client)
    const { entries, diaryCount, docCount } = buildTree(lib)
    const tagSet = new Set<string>()
    for (const t of lib.diaryTags.values()) tagSet.add(t)
    for (const t of lib.docTags.values()) tagSet.add(t)
    return {
      edfPath,
      fileName: basename(edfPath),
      guid: lib.info.guid ? String(lib.info.guid) : null,
      encrypted: Boolean(lib.info.encrypted),
      entries,
      diaryCount,
      docCount,
      tags: [...tagSet]
    }
  })
}

interface EdiaryJobOptions {
  exePath: string
  edfPath: string
  fileKey?: string
  asCopy?: boolean
  targetFolderName?: string
}

function parseJobOptions(raw: unknown): EdiaryJobOptions {
  try {
    const o = JSON.parse(String(raw || '{}'))
    return {
      exePath: String(o.exePath || ''),
      edfPath: String(o.edfPath || ''),
      fileKey: typeof o.fileKey === 'string' && o.fileKey ? o.fileKey : undefined,
      asCopy: Boolean(o.asCopy),
      targetFolderName: typeof o.targetFolderName === 'string' ? o.targetFolderName : undefined
    }
  } catch {
    return { exePath: '', edfPath: '' }
  }
}

function updateJobCounts(jobId: string): void {
  getDatabase()
    .prepare(
      `UPDATE import_jobs SET
         processed = (SELECT COUNT(*) FROM import_items WHERE job_id = ? AND status IN ('done','skipped','failed')),
         succeeded = (SELECT COUNT(*) FROM import_items WHERE job_id = ? AND status = 'done'),
         skipped = (SELECT COUNT(*) FROM import_items WHERE job_id = ? AND status = 'skipped'),
         failed = (SELECT COUNT(*) FROM import_items WHERE job_id = ? AND status = 'failed'),
         updated_at = ?
       WHERE id = ?`
    )
    .run(jobId, jobId, jobId, jobId, Date.now(), jobId)
}

function setJobStatus(
  jobId: string,
  status: ImportJobStatus,
  fields: { error?: string | null; currentItem?: string | null; finished?: boolean } = {}
): void {
  const d = getDatabase()
  const sets = ['status = ?', 'updated_at = ?']
  const args: any[] = [status, Date.now()]
  if (fields.error !== undefined) {
    sets.push('error = ?')
    args.push(fields.error)
  }
  if (fields.currentItem !== undefined) {
    sets.push('current_item = ?')
    args.push(fields.currentItem)
  }
  if (fields.finished) {
    sets.push('finished_at = ?')
    args.push(Date.now())
  }
  args.push(jobId)
  d.prepare(`UPDATE import_jobs SET ${sets.join(', ')} WHERE id = ?`).run(...args)
  updateJobCounts(jobId)
}

function formatOpenError(err: unknown, hadPassword: boolean): string {
  const msg = err instanceof Error ? err.message : String(err)
  if (/password|密码|decrypt|encrypt/i.test(msg)) {
    return hadPassword ? `打开 eDiary 日记本失败：密码不正确（${msg}）` : `eDiary 日记本已加密，请输入日记本密码（${msg}）`
  }
  return `打开 eDiary 日记本失败：${msg}`
}

function parentPathOf(rawById: Map<string, RawEntry>, parentId: string | undefined): string[] {
  const parts: string[] = []
  let cur = parentId ? String(parentId) : ''
  const guard = new Set<string>()
  while (cur && !guard.has(cur)) {
    guard.add(cur)
    const entry = rawById.get(cur)
    if (!entry) break
    parts.unshift((entry.title || '未命名分组').trim() || '未命名分组')
    cur = entry.parent_id ? String(entry.parent_id) : ''
  }
  return parts
}

export async function startEdiaryImport(params: EdiaryStartParams): Promise<ImportJobView> {
  const { exePath, edfPath } = validateParams(params)
  const password = params.password || undefined
  if (activeJobs.size > 0) throw new Error('已有 eDiary 导入任务正在进行，请先完成或停止它')
  const selectedDiaryIds = [...new Set((params.selectedDiaryIds ?? []).filter(Boolean))]
  const selectedDocIds = [...new Set((params.selectedDocIds ?? []).filter(Boolean))]
  if (!selectedDiaryIds.length && !selectedDocIds.length) throw new Error('请至少选择一篇日记或文档')

  const { lib, fileKey } = await withEdiarySession({ exePath, edfPath, password }, async (client) => {
    const library = await readLibrary(client)
    return { lib: library, fileKey: fileKeyFor(library.info, edfPath) }
  })
  const diaryById = new Map(lib.diaries.filter((d) => !d.is_folder).map((d) => [d.id, d]))
  const docById = new Map(lib.docs.filter((d) => !d.is_folder).map((d) => [d.id, d]))
  const items: { kind: 'diary' | 'doc'; id: string; name: string }[] = []
  for (const id of selectedDiaryIds) {
    const entry = diaryById.get(id)
    if (entry) items.push({ kind: 'diary', id, name: (entry.title || '未命名日记').trim() || '未命名日记' })
  }
  for (const id of selectedDocIds) {
    const entry = docById.get(id)
    if (entry) items.push({ kind: 'doc', id, name: (entry.title || '未命名文档').trim() || '未命名文档' })
  }
  if (!items.length) throw new Error('选中的条目在 eDiary 日记本中不存在，请重新读取目录后再试')

  const d = getDatabase()
  const root = await createFolder(null, uniqueRootFolderName((params.targetFolderName || '').trim() || 'eDiary 导入'))
  const jobId = `job_${randomUUID().replace(/-/g, '').slice(0, 16)}`
  const now = Date.now()
  d.prepare(
    `INSERT INTO import_jobs(id, provider, status, target_folder_id, target_folder_name, total, processed, succeeded, skipped, failed, options_json, created_at, updated_at)
     VALUES (?, 'ediary', 'pending', ?, ?, ?, 0, 0, 0, 0, ?, ?, ?)`
  ).run(
    jobId,
    root.id,
    root.name,
    items.length,
    JSON.stringify({ exePath, edfPath, fileKey, asCopy: Boolean(params.asCopy), targetFolderName: root.name }),
    now,
    now
  )
  const insertItem = d.prepare(
    `INSERT INTO import_items(id, job_id, kind, source_id, source_name, target_folder_id, status, warnings_json, sort_order)
     VALUES (?, ?, ?, ?, ?, ?, 'pending', '[]', ?)`
  )
  items.forEach((it, idx) =>
    insertItem.run(`ii_${randomUUID().replace(/-/g, '').slice(0, 16)}`, jobId, it.kind, it.id, it.name, root.id, idx)
  )
  if (password) jobPasswords.set(jobId, password)
  else jobPasswords.delete(jobId)

  launchEdiaryRunner(jobId)
  return getImportJob(jobId) as ImportJobView
}

function launchEdiaryRunner(jobId: string): void {
  if (activeJobs.has(jobId)) return
  const control: ActiveJob = { id: jobId, canceled: false, paused: false, client: null }
  activeJobs.set(jobId, control)
  void runEdiaryJob(jobId, control)
    .catch((err) => {
      try {
        setJobStatus(jobId, 'failed', {
          error: err instanceof Error ? err.message : String(err),
          currentItem: null,
          finished: true
        })
      } catch {
        // ignore
      }
    })
    .finally(() => {
      activeJobs.delete(jobId)
      try {
        control.client?.close()
      } catch {
        // ignore
      }
      control.client = null
      const job = getEdiaryJob(jobId)
      if (!job || job.status === 'completed' || job.status === 'canceled') jobPasswords.delete(jobId)
    })
}

async function runEdiaryJob(jobId: string, control: ActiveJob): Promise<void> {
  const d = getDatabase()
  const jobRow = d.prepare('SELECT * FROM import_jobs WHERE id = ?').get(jobId) as any
  if (!jobRow) return
  const opts = parseJobOptions(jobRow.options_json)
  const targetRootId = jobRow.target_folder_id ? String(jobRow.target_folder_id) : null
  if (!opts.exePath || !opts.edfPath) {
    setJobStatus(jobId, 'failed', { error: '任务缺少 eDiary 文件信息，请重新发起导入', finished: true })
    return
  }
  if (!targetRootId) {
    setJobStatus(jobId, 'failed', { error: '导入目标文件夹不存在', finished: true })
    return
  }
  const password = jobPasswords.get(jobId)
  setJobStatus(jobId, 'running', { error: null, currentItem: null })
  const client = new EdiaryMcpClient({ exePath: opts.exePath, password })
  control.client = client
  try {
    await client.connect()
    await client.callTool('ediary_file_open', { file: opts.edfPath, ...(password ? { password } : {}) })
  } catch (err) {
    setJobStatus(jobId, 'failed', { error: formatOpenError(err, Boolean(password)), currentItem: null, finished: true })
    try {
      client.close()
    } catch {
      // ignore
    }
    control.client = null
    return
  }

  let fatalMessage: string | null = null
  try {
    const lib = await readLibrary(client)
    const fileKey = opts.fileKey || fileKeyFor(lib.info, opts.edfPath)
    const diaryRaw = new Map<string, RawDiaryBrief>(lib.diaries.map((x) => [x.id, x]))
    const docRaw = new Map<string, RawDocBrief>(lib.docs.map((x) => [x.id, x]))
    const rawAll = new Map<string, RawEntry>()
    for (const x of lib.diaries) rawAll.set(x.id, x)
    for (const x of lib.docs) rawAll.set(x.id, x)
    const folderCache = new Map<string, string>()
    const ensureLocalFolder = async (names: string[]): Promise<string> => {
      let parent = targetRootId
      let key = ''
      for (const name of names) {
        key = key ? `${key}/${name}` : name
        let id = folderCache.get(key)
        if (!id) {
          id = (await createFolder(parent, name)).id
          folderCache.set(key, id)
        }
        parent = id
      }
      return parent
    }
    const items = d
      .prepare(
        "SELECT * FROM import_items WHERE job_id = ? AND status IN ('pending', 'fetching', 'parsing') ORDER BY sort_order, rowid"
      )
      .all(jobId) as any[]
    for (const item of items) {
      if (control.canceled || control.paused) break
      const itemId = String(item.id)
      const sourceId = String(item.source_id)
      const kind: 'diary' | 'doc' = item.kind === 'diary' ? 'diary' : 'doc'
      const sourceName = String(item.source_name || '')
      d.prepare("UPDATE import_items SET status = 'fetching', error = NULL WHERE id = ?").run(itemId)
      d.prepare('UPDATE import_jobs SET current_item = ?, updated_at = ? WHERE id = ?').run(sourceName, Date.now(), jobId)
      try {
        const key = `${fileKey}:${sourceId}`
        if (!opts.asCopy) {
          const existing = await findEdiaryDoc(key)
          if (existing) {
            d.prepare("UPDATE import_items SET status = 'skipped', error = ?, local_doc_id = ? WHERE id = ?").run(
              '已导入过，已跳过',
              existing.id,
              itemId
            )
            updateJobCounts(jobId)
            continue
          }
        }
        const detail = await client.callTool<EdiaryArticleDetail>(
          kind === 'diary' ? 'ediary_diary_get' : 'ediary_doc_get',
          { id: sourceId },
          60000
        )
        d.prepare("UPDATE import_items SET status = 'parsing' WHERE id = ?").run(itemId)
        const tagMap = kind === 'diary' ? lib.diaryTags : lib.docTags
        const tagNames = (detail.tag_ids ?? [])
          .map((id) => tagMap.get(id))
          .filter((name): name is string => Boolean(name))
        const rawEntry = rawAll.get(detail.id || sourceId)
        const parentId = detail.parent_id ?? rawEntry?.parent_id
        const parentGroupPath =
          kind === 'diary' ? parentPathOf(diaryRaw, parentId) : parentPathOf(docRaw, parentId)
        const converted = convertEdiaryArticle({ ...detail, id: detail.id || sourceId }, { kind, tagNames, parentGroupPath })
        const folderId = kind === 'diary' ? null : await ensureLocalFolder(parentGroupPath)
        const saved = await insertDocument({
          folderId,
          title: converted.title,
          content: converted.content,
          source: 'ediary',
          importedAt: Date.now(),
          kind: kind === 'diary' ? 'diary' : 'note',
          diaryDate: converted.diaryDate,
          diaryGroup: converted.diaryGroup,
          tags: converted.tags,
          ediaryId: opts.asCopy ? null : key
        })
        d.prepare("UPDATE import_items SET status = 'done', error = NULL, local_doc_id = ?, warnings_json = ? WHERE id = ?").run(
          saved.id,
          JSON.stringify(converted.warnings.slice(0, 50)),
          itemId
        )
      } catch (err) {
        if (control.canceled) {
          d.prepare("UPDATE import_items SET status = 'pending', error = NULL WHERE id = ?").run(itemId)
          break
        }
        const message = (err instanceof Error ? err.message : String(err)).slice(0, 300)
        d.prepare("UPDATE import_items SET status = 'failed', error = ? WHERE id = ?").run(message, itemId)
        updateJobCounts(jobId)
        if (!client.isAlive()) {
          fatalMessage = message
          break
        }
      }
      updateJobCounts(jobId)
    }
  } finally {
    try {
      if (client.isAlive()) await client.callTool('ediary_file_close', {}, 4000)
    } catch {
      // ignore
    }
    try {
      client.close()
    } catch {
      // ignore
    }
    control.client = null
  }

  if (control.canceled) {
    setJobStatus(jobId, 'canceled', { currentItem: null, finished: true })
  } else if (control.paused) {
    setJobStatus(jobId, 'paused', { currentItem: null })
  } else if (fatalMessage) {
    setJobStatus(jobId, 'failed', { error: fatalMessage, currentItem: null, finished: true })
  } else {
    const remaining =
      ((d.prepare("SELECT COUNT(*) AS c FROM import_items WHERE job_id = ? AND status IN ('pending','fetching','parsing')").get(jobId) as any)
        ?.c as number) ?? 0
    setJobStatus(jobId, remaining > 0 ? 'interrupted' : 'completed', { currentItem: null, finished: true })
  }
}

export function getEdiaryJob(jobId: string): ImportJobView | null {
  const job = getImportJob(jobId)
  return job && job.provider === 'ediary' ? job : null
}

export function getEdiaryLatestJob(): ImportJobView | null {
  return getLatestImportJob('ediary')
}

export async function pauseEdiaryJob(jobId: string): Promise<void> {
  const control = activeJobs.get(jobId)
  if (control) {
    control.paused = true
    setJobStatus(jobId, 'paused', { currentItem: null })
    return
  }
  const job = getEdiaryJob(jobId)
  if (job && job.status === 'running') setJobStatus(jobId, 'paused', { currentItem: null })
}

export async function cancelEdiaryJob(jobId: string): Promise<void> {
  const control = activeJobs.get(jobId)
  if (control) {
    control.canceled = true
    control.paused = false
    try {
      control.client?.close()
    } catch {
      // ignore
    }
    return
  }
  const job = getEdiaryJob(jobId)
  if (job && ['paused', 'interrupted', 'pending', 'running'].includes(job.status)) {
    setJobStatus(jobId, 'canceled', { currentItem: null, finished: true })
  }
}

export async function resumeEdiaryJob(jobId: string, password?: string): Promise<ImportJobView> {
  const job = getEdiaryJob(jobId)
  if (!job) throw new Error('导入任务不存在')
  const control = activeJobs.get(jobId)
  if (control) {
    control.paused = false
    control.canceled = false
    setJobStatus(jobId, 'running', { error: null })
    return getImportJob(jobId) as ImportJobView
  }
  if (activeJobs.size > 0) throw new Error('已有其它 eDiary 导入任务正在进行')
  if (password) jobPasswords.set(jobId, password)
  const d = getDatabase()
  d.prepare("UPDATE import_items SET status = 'pending', error = NULL WHERE job_id = ? AND status IN ('fetching', 'parsing')").run(jobId)
  setJobStatus(jobId, 'pending', { error: null, currentItem: null })
  d.prepare('UPDATE import_jobs SET finished_at = NULL WHERE id = ?').run(jobId)
  launchEdiaryRunner(jobId)
  return getImportJob(jobId) as ImportJobView
}

export async function retryEdiaryFailed(jobId: string, password?: string): Promise<ImportJobView> {
  const job = getEdiaryJob(jobId)
  if (!job) throw new Error('导入任务不存在')
  if (activeJobs.has(jobId)) throw new Error('导入任务仍在进行中')
  if (activeJobs.size > 0) throw new Error('已有其它 eDiary 导入任务正在进行')
  if (password) jobPasswords.set(jobId, password)
  const d = getDatabase()
  d.prepare("UPDATE import_items SET status = 'pending', error = NULL WHERE job_id = ? AND status = 'failed'").run(jobId)
  setJobStatus(jobId, 'pending', { error: null, currentItem: null })
  d.prepare('UPDATE import_jobs SET finished_at = NULL WHERE id = ?').run(jobId)
  launchEdiaryRunner(jobId)
  return getImportJob(jobId) as ImportJobView
}

export function shutdownEdiarySessions(): void {
  for (const control of activeJobs.values()) {
    control.canceled = true
    control.paused = false
  }
  for (const control of activeJobs.values()) {
    try {
      control.client?.close()
    } catch {
      // ignore
    }
  }
  closeAllEdiaryClients()
  jobPasswords.clear()
}
