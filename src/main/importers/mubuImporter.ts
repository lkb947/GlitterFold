import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { shell } from 'electron'
import type {
  ImportItemView,
  ImportJobStatus,
  ImportJobView,
  MubuDetectResult,
  MubuEntry,
  MubuStartParams,
  MubuTree
} from '../../shared/types'
import {
  createFolder,
  findMubuDoc,
  getDataDirectory,
  getDatabase,
  getSetting,
  insertDocument,
  setSetting
} from '../db'
import { readMubuSession, type MubuSession } from './mubuSession'
import { getWebSession } from './mubuWebLogin'
import { MubuApi, MubuSessionExpiredError } from './mubuClient'
import { localizeDocumentImages, normalizeMubuDocument, resolveMubuResourceUrl } from './mubuNormalize'
import { saveImageBase64, saveImageBuffer } from '../assets'
import { randomUUID } from 'node:crypto'

interface ActiveJobControl {
  paused: boolean
  canceled: boolean
  running: Promise<void> | null
}

const activeJobs = new Map<string, ActiveJobControl>()
let cachedEntries: MubuEntry[] | null = null
let cachedAccountName = ''

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function nowMs(): number {
  return Date.now()
}

// ------------------------------------------------------------- detect & tree

async function resolveValidSession(): Promise<{
  session: MubuSession | null
  accountName: string
  reason: string
  storageFound: boolean
}> {
  const desktop = readMubuSession()
  const candidates: MubuSession[] = []
  if (desktop.session) candidates.push(desktop.session)
  const web = getWebSession()
  if (web) candidates.push(web)
  if (!candidates.length) {
    return {
      session: null,
      accountName: '',
      reason: desktop.reason ?? '未检测到幕布登录态',
      storageFound: Boolean(desktop.storageRoot)
    }
  }
  let reason = '连接幕布服务失败'
  for (const session of candidates) {
    try {
      const api = new MubuApi(session)
      const account = await api.account()
      return {
        session,
        accountName: account.name || session.displayName || '幕布账号',
        reason: '',
        storageFound: Boolean(desktop.storageRoot)
      }
    } catch (err) {
      reason = err instanceof Error ? err.message : '连接幕布服务失败'
    }
  }
  return { session: null, accountName: '', reason, storageFound: Boolean(desktop.storageRoot) }
}

export async function detectMubu(): Promise<MubuDetectResult> {
  const resolved = await resolveValidSession()
  if (!resolved.session) {
    return { available: false, storageFound: resolved.storageFound, reason: resolved.reason }
  }
  return { available: true, storageFound: resolved.storageFound, accountName: resolved.accountName }
}

function countTree(entries: MubuEntry[]): { folderCount: number; docCount: number } {
  let folderCount = 0
  let docCount = 0
  const walk = (list: MubuEntry[]): void => {
    for (const entry of list) {
      if (entry.kind === 'folder') {
        folderCount += 1
        walk(entry.children ?? [])
      } else {
        docCount += 1
      }
    }
  }
  walk(entries)
  return { folderCount, docCount }
}

async function fetchFolderEntries(api: MubuApi, folderId: string, visited: Set<string>, depth: number): Promise<MubuEntry[]> {
  if (visited.has(folderId) || depth > 40) return []
  visited.add(folderId)
  const { folders, documents } = await api.listFolder(folderId)
  const entries: MubuEntry[] = []
  for (const folder of folders) {
    const children = await fetchFolderEntries(api, folder.id, visited, depth + 1)
    entries.push({ kind: 'folder', id: folder.id, name: folder.name, children })
  }
  for (const doc of documents) {
    entries.push({ kind: 'doc', id: doc.id, name: doc.name, encrypted: doc.encrypted })
  }
  return entries
}

export async function fetchMubuTree(): Promise<MubuTree> {
  const resolved = await resolveValidSession()
  const session = resolved.session
  if (!session) throw new Error(resolved.reason || '未检测到幕布登录态')
  const api = new MubuApi(session)
  const entries = await fetchFolderEntries(api, '0', new Set(), 0)
  cachedEntries = entries
  cachedAccountName = resolved.accountName || session.displayName || ''
  const counts = countTree(entries)
  return { accountName: cachedAccountName, entries, ...counts }
}

// ------------------------------------------------------------------ helpers

function rowToJobView(row: any, itemRows: any[]): ImportJobView {
  const items: ImportItemView[] = itemRows.map((r) => {
    let warnings: string[] = []
    try {
      const parsed = r.warnings_json ? JSON.parse(String(r.warnings_json)) : []
      if (Array.isArray(parsed)) warnings = parsed.map(String)
    } catch {
      warnings = []
    }
    return {
      id: String(r.id),
      kind: r.kind === 'folder' ? 'folder' : 'doc',
      sourceId: String(r.source_id),
      sourceName: String(r.source_name),
      status: r.status,
      error: r.error ? String(r.error) : null,
      localDocId: r.local_doc_id ? String(r.local_doc_id) : null,
      warnings
    }
  })
  const docItems = items.filter((i) => i.kind === 'doc')
  const succeeded = docItems.filter((i) => i.status === 'done').length
  const skipped = docItems.filter((i) => i.status === 'skipped').length
  const failed = docItems.filter((i) => i.status === 'failed').length
  return {
    id: String(row.id),
    provider: (['files', 'ediary', 'ediary-files'].includes(String(row.provider)) ? String(row.provider) : 'mubu') as ImportJobView['provider'],
    status: String(row.status) as ImportJobStatus,
    targetFolderId: row.target_folder_id ? String(row.target_folder_id) : null,
    targetFolderName: String(row.target_folder_name || ''),
    total: docItems.length,
    processed: succeeded + skipped + failed,
    succeeded,
    skipped,
    failed,
    currentItem: row.current_item ? String(row.current_item) : null,
    items,
    createdAt: Number(row.created_at),
    finishedAt: row.finished_at != null ? Number(row.finished_at) : null,
    error: row.error ? String(row.error) : null
  }
}

function loadJob(jobId: string): ImportJobView | null {
  const d = getDatabase()
  const row = d.prepare('SELECT * FROM import_jobs WHERE id = ?').get(jobId) as any
  if (!row) return null
  const items = d.prepare('SELECT * FROM import_items WHERE job_id = ? ORDER BY sort_order, rowid').all(jobId) as any[]
  return rowToJobView(row, items)
}

function refreshJobRow(jobId: string): void {
  const d = getDatabase()
  const counts = d
    .prepare(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS done,
         SUM(CASE WHEN status = 'skipped' THEN 1 ELSE 0 END) AS skipped,
         SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed
       FROM import_items WHERE job_id = ? AND kind = 'doc'`
    )
    .get(jobId) as any
  const total = Number(counts?.total ?? 0)
  const done = Number(counts?.done ?? 0)
  const skipped = Number(counts?.skipped ?? 0)
  const failed = Number(counts?.failed ?? 0)
  d.prepare(
    'UPDATE import_jobs SET total = ?, processed = ?, succeeded = ?, skipped = ?, failed = ?, updated_at = ? WHERE id = ?'
  ).run(total, done + skipped + failed, done, skipped, failed, nowMs(), jobId)
}

function updateItem(
  itemId: string,
  patch: { status?: string; localDocId?: string | null; error?: string | null; warnings?: string[] }
): void {
  const d = getDatabase()
  const existing = d.prepare('SELECT * FROM import_items WHERE id = ?').get(itemId) as any
  if (!existing) return
  const status = patch.status ?? existing.status
  const localDocId = patch.localDocId !== undefined ? patch.localDocId : existing.local_doc_id
  const error = patch.error !== undefined ? patch.error : existing.error
  const warningsJson = patch.warnings !== undefined ? JSON.stringify(patch.warnings.slice(0, 50)) : existing.warnings_json
  d.prepare('UPDATE import_items SET status = ?, local_doc_id = ?, error = ?, warnings_json = ? WHERE id = ?').run(
    status,
    localDocId ?? null,
    error ?? null,
    warningsJson ?? null,
    itemId
  )
}

function setJobFields(
  jobId: string,
  fields: { status?: string; currentItem?: string | null; error?: string | null; finishedAt?: number | null }
): void {
  const sets: string[] = []
  const params: any[] = []
  if (fields.status !== undefined) {
    sets.push('status = ?')
    params.push(fields.status)
  }
  if (fields.currentItem !== undefined) {
    sets.push('current_item = ?')
    params.push(fields.currentItem)
  }
  if (fields.error !== undefined) {
    sets.push('error = ?')
    params.push(fields.error)
  }
  if (fields.finishedAt !== undefined) {
    sets.push('finished_at = ?')
    params.push(fields.finishedAt)
  }
  sets.push('updated_at = ?')
  params.push(nowMs(), jobId)
  getDatabase()
    .prepare(`UPDATE import_jobs SET ${sets.join(', ')} WHERE id = ?`)
    .run(...params)
}

function uniqueRootFolderName(base: string): string {
  const clean = (base || '幕布导入').trim() || '幕布导入'
  const existing = new Set(
    (getDatabase().prepare('SELECT name FROM folders WHERE parent_id IS NULL AND deleted_at IS NULL').all() as any[]).map(
      (r) => String(r.name)
    )
  )
  if (!existing.has(clean)) return clean
  for (let i = 2; i < 1000; i += 1) {
    const candidate = `${clean} (${i})`
    if (!existing.has(candidate)) return candidate
  }
  return `${clean} ${Date.now()}`
}

interface SelectedDoc {
  entry: MubuEntry
  ancestorFolderIds: string[]
}

function resolveSelection(
  entries: MubuEntry[],
  selectedFolderIds: Set<string>,
  selectedDocIds: Set<string>
): { neededFolders: Set<string>; docs: SelectedDoc[] } {
  const neededFolders = new Set<string>()
  const docs: SelectedDoc[] = []
  const addAncestors = (ancestors: string[]): void => {
    for (const id of ancestors) neededFolders.add(id)
  }
  const walk = (list: MubuEntry[], ancestors: string[], insideSelected: boolean): void => {
    for (const entry of list) {
      if (entry.kind === 'folder') {
        const selected = insideSelected || selectedFolderIds.has(entry.id)
        if (selected) {
          neededFolders.add(entry.id)
          addAncestors(ancestors)
        }
        walk(entry.children ?? [], [...ancestors, entry.id], selected)
      } else {
        if (insideSelected || selectedDocIds.has(entry.id)) {
          addAncestors(ancestors)
          docs.push({ entry, ancestorFolderIds: [...ancestors] })
        }
      }
    }
  }
  walk(entries, [], false)
  return { neededFolders, docs }
}

// ------------------------------------------------------------------- start

export async function startMubuImport(params: MubuStartParams): Promise<ImportJobView> {
  if (!cachedEntries) await fetchMubuTree()
  const entries = cachedEntries ?? []
  const selectedFolderIds = new Set(params.selectedFolderIds ?? [])
  const selectedDocIds = new Set(params.selectedDocIds ?? [])
  const { neededFolders, docs } = resolveSelection(entries, selectedFolderIds, selectedDocIds)
  const asCopy = Boolean(params.asCopy)
  const baseName = (params.targetFolderName || '幕布导入').trim() || '幕布导入'
  const rootName = uniqueRootFolderName(baseName)
  const targetRoot = await createFolder(null, rootName)

  const folderMap = new Map<string, string>()
  const materialize = async (list: MubuEntry[], localParentId: string): Promise<void> => {
    for (const entry of list) {
      if (entry.kind === 'folder') {
        if (!neededFolders.has(entry.id)) continue
        const local = await createFolder(localParentId, entry.name)
        folderMap.set(entry.id, local.id)
        await materialize(entry.children ?? [], local.id)
      }
    }
  }
  await materialize(entries, targetRoot.id)

  const d = getDatabase()
  const jobId = `job_${randomUUID().replace(/-/g, '').slice(0, 16)}`
  const now = nowMs()
  d.prepare(
    `INSERT INTO import_jobs(id, provider, status, target_folder_id, target_folder_name, total, processed, succeeded, skipped, failed, options_json, created_at, updated_at)
     VALUES (?, 'mubu', 'pending', ?, ?, ?, 0, 0, 0, 0, ?, ?, ?)`
  ).run(jobId, targetRoot.id, rootName, docs.length, JSON.stringify({ asCopy }), now, now)

  const insertItem = d.prepare(
    `INSERT INTO import_items(id, job_id, kind, source_id, source_name, source_folder_path, target_folder_id, status, warnings_json, sort_order)
     VALUES (?, ?, 'doc', ?, ?, ?, ?, 'pending', '[]', ?)`
  )
  docs.forEach((doc, index) => {
    const parentSourceFolder = doc.ancestorFolderIds[doc.ancestorFolderIds.length - 1]
    const targetFolderId = parentSourceFolder ? folderMap.get(parentSourceFolder) ?? targetRoot.id : targetRoot.id
    insertItem.run(
      `ii_${randomUUID().replace(/-/g, '').slice(0, 16)}`,
      jobId,
      doc.entry.id,
      doc.entry.name,
      JSON.stringify(doc.ancestorFolderIds),
      targetFolderId,
      index
    )
  })
  refreshJobRow(jobId)
  if (docs.length > 0) launchRunner(jobId)
  else setJobFields(jobId, { status: 'completed', finishedAt: nowMs() })
  return (loadJob(jobId) as ImportJobView) ?? {
    id: jobId,
    provider: 'mubu',
    status: 'pending',
    targetFolderId: targetRoot.id,
    targetFolderName: rootName,
    total: 0,
    processed: 0,
    succeeded: 0,
    skipped: 0,
    failed: 0,
    currentItem: null,
    items: [],
    createdAt: now,
    finishedAt: null,
    error: null
  }
}

// ------------------------------------------------------------------ runner

function desktopImageHeaders(session: MubuSession): Record<string, string> {
  return {
    'mubu-desktop': 'true',
    platform: 'windows',
    'platform-version': '10.0.26100',
    'User-Agent': 'windows Mubu Electron',
    token: session.token,
    userId: session.userId
  }
}

async function downloadImageAsAsset(url: string, session: MubuSession): Promise<{ assetId: string } | null> {
  if (/^data:image\/(png|jpe?g|gif|webp);base64,/i.test(url)) {
    const asset = await saveImageBase64(url)
    return { assetId: asset.id }
  }
  const resolved = resolveMubuResourceUrl(url)
  if (!resolved || !/^https?:\/\//i.test(resolved)) return null
  const host = new URL(resolved).hostname.toLowerCase()
  const isMubuHost = host === 'mubu.com' || host.endsWith('.mubu.com')
  const headers: Record<string, string> = isMubuHost
    ? desktopImageHeaders(session)
    : { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) GlitterFold/1.0' }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 30_000)
  try {
    const response = await fetch(resolved, { headers, signal: controller.signal })
    if (!response.ok) return null
    const length = Number(response.headers.get('content-length') || 0)
    if (length > 30 * 1024 * 1024) return null
    const arrayBuffer = await response.arrayBuffer()
    if (arrayBuffer.byteLength > 30 * 1024 * 1024) return null
    const buffer = Buffer.from(arrayBuffer)
    const asset = await saveImageBuffer(buffer, null, resolved)
    return { assetId: asset.id }
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

function sanitizeError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err)
  return raw.replace(/\s+/g, ' ').trim().slice(0, 300) || '导入失败'
}

function launchRunner(jobId: string): void {
  const existing = activeJobs.get(jobId)
  if (existing?.running) return
  const control: ActiveJobControl = { paused: false, canceled: false, running: null }
  activeJobs.set(jobId, control)
  control.running = runJob(jobId, control).finally(() => {
    activeJobs.delete(jobId)
  })
}

async function runJob(jobId: string, control: ActiveJobControl): Promise<void> {
  const d = getDatabase()
  const jobRow = d.prepare('SELECT * FROM import_jobs WHERE id = ?').get(jobId) as any
  if (!jobRow) return
  let asCopy = false
  try {
    const options = JSON.parse(String(jobRow.options_json || '{}'))
    asCopy = Boolean(options.asCopy)
  } catch {
    asCopy = false
  }

  const resolved = await resolveValidSession()
  const session = resolved.session
  if (!session) {
    setJobFields(jobId, { status: 'failed', error: resolved.reason || '未检测到幕布登录态', currentItem: null, finishedAt: nowMs() })
    return
  }
  const api = new MubuApi(session)

  // 恢复上次中断时卡在中间态的项目
  d.prepare(
    "UPDATE import_items SET status = 'pending' WHERE job_id = ? AND status IN ('fetching', 'parsing', 'assets')"
  ).run(jobId)
  setJobFields(jobId, { status: 'running', error: null, finishedAt: null, currentItem: null })

  const rawDir = join(getDataDirectory(), 'imports', jobId)
  mkdirSync(rawDir, { recursive: true })

  let fatal: string | null = null
  const items = d.prepare("SELECT * FROM import_items WHERE job_id = ? AND status = 'pending' ORDER BY sort_order, rowid").all(jobId) as any[]

  for (const item of items) {
    if (control.canceled) break
    if (control.paused) {
      setJobFields(jobId, { status: 'paused', currentItem: null })
      while (control.paused && !control.canceled) await sleep(250)
      if (control.canceled) break
      setJobFields(jobId, { status: 'running' })
    }

    const sourceId = String(item.source_id)
    const sourceName = String(item.source_name)
    try {
      if (!asCopy) {
        const existing = await findMubuDoc(sourceId)
        if (existing) {
          updateItem(item.id, {
            status: 'skipped',
            localDocId: existing.id,
            error: existing.deletedAt ? '已导入过（当前在回收站）' : null
          })
          refreshJobRow(jobId)
          continue
        }
      }

      setJobFields(jobId, { currentItem: sourceName })
      updateItem(item.id, { status: 'fetching', error: null })
      const payload = await api.getDocument(sourceId)
      try {
        writeFileSync(
          join(rawDir, `${sourceId.replace(/[^a-zA-Z0-9_-]/g, '_')}.json`),
          JSON.stringify({ name: payload.name, baseVersion: payload.baseVersion, definition: payload.definition }),
          'utf8'
        )
      } catch {
        // 原始缓存写失败不影响导入
      }

      updateItem(item.id, { status: 'parsing' })
      const normalized = normalizeMubuDocument({ name: payload.name || sourceName, definition: payload.definition }, sourceName)
      updateItem(item.id, { status: 'assets' })
      const imageWarnings = await localizeDocumentImages(normalized.content, (url) => downloadImageAsAsset(url, session))
      const warnings = [...normalized.warnings, ...imageWarnings]

      const created = await insertDocument({
        folderId: item.target_folder_id ? String(item.target_folder_id) : jobRow.target_folder_id,
        title: normalized.title,
        content: normalized.content,
        source: 'mubu',
        mubuDocId: asCopy ? null : sourceId,
        mubuVersion: typeof payload.baseVersion === 'number' ? payload.baseVersion : null,
        importedAt: nowMs()
      })
      updateItem(item.id, { status: 'done', localDocId: created.id, error: null, warnings })
      refreshJobRow(jobId)
    } catch (err) {
      const message = sanitizeError(err)
      updateItem(item.id, { status: 'failed', error: message })
      refreshJobRow(jobId)
      if (err instanceof MubuSessionExpiredError) {
        fatal = message
        break
      }
    }
    await sleep(120)
  }

  if (fatal) {
    setJobFields(jobId, { status: 'failed', error: fatal, currentItem: null, finishedAt: nowMs() })
  } else if (control.canceled) {
    setJobFields(jobId, { status: 'canceled', currentItem: null, finishedAt: nowMs() })
  } else {
    refreshJobRow(jobId)
    const remaining = (
      d.prepare("SELECT COUNT(*) AS c FROM import_items WHERE job_id = ? AND status IN ('pending', 'fetching', 'parsing', 'assets')").get(jobId) as any
    ).c
    setJobFields(jobId, {
      status: Number(remaining) > 0 ? 'paused' : 'completed',
      currentItem: null,
      finishedAt: Number(remaining) > 0 ? null : nowMs()
    })
  }
  refreshJobRow(jobId)
}

// ------------------------------------------------------------- job controls

export function getImportJob(jobId: string): ImportJobView | null {
  return loadJob(jobId)
}

export function getLatestImportJob(provider?: string): ImportJobView | null {
  const db = getDatabase()
  const row = provider
    ? (db.prepare('SELECT id FROM import_jobs WHERE provider = ? ORDER BY created_at DESC LIMIT 1').get(provider) as any)
    : (db.prepare('SELECT id FROM import_jobs ORDER BY created_at DESC LIMIT 1').get() as any)
  return row ? loadJob(String(row.id)) : null
}

export async function pauseMubuJob(jobId: string): Promise<void> {
  const control = activeJobs.get(jobId)
  if (!control) return
  control.paused = true
  setJobFields(jobId, { status: 'paused' })
}

export async function cancelMubuJob(jobId: string): Promise<void> {
  const control = activeJobs.get(jobId)
  if (control) {
    control.canceled = true
    control.paused = false
    return
  }
  const job = loadJob(jobId)
  if (job && ['paused', 'interrupted', 'pending', 'running'].includes(job.status)) {
    setJobFields(jobId, { status: 'canceled', currentItem: null, finishedAt: nowMs() })
  }
}

export async function resumeMubuJob(jobId: string): Promise<ImportJobView> {
  const control = activeJobs.get(jobId)
  if (control) {
    control.paused = false
    setJobFields(jobId, { status: 'running' })
    return loadJob(jobId) as ImportJobView
  }
  const job = loadJob(jobId)
  if (!job) throw new Error('导入任务不存在')
  if (job.provider !== 'mubu') throw new Error('该任务不是幕布导入任务')
  setJobFields(jobId, { status: 'pending', error: null, finishedAt: null, currentItem: null })
  launchRunner(jobId)
  return loadJob(jobId) as ImportJobView
}

export async function retryFailedItems(jobId: string): Promise<ImportJobView> {
  const job = loadJob(jobId)
  if (!job) throw new Error('导入任务不存在')
  getDatabase().prepare("UPDATE import_items SET status = 'pending', error = NULL WHERE job_id = ? AND status = 'failed'").run(jobId)
  refreshJobRow(jobId)
  setJobFields(jobId, { status: 'pending', error: null, finishedAt: null, currentItem: null })
  const control = activeJobs.get(jobId)
  if (control) {
    control.paused = false
    control.canceled = false
  } else {
    launchRunner(jobId)
  }
  return loadJob(jobId) as ImportJobView
}

export function recoverInterruptedJobs(): void {
  const d = getDatabase()
  const now = nowMs()
  d.prepare("UPDATE import_jobs SET status = 'interrupted', current_item = NULL, updated_at = ? WHERE status IN ('running', 'pending', 'paused')").run(now)
  d.prepare(
    "UPDATE import_items SET status = 'pending' WHERE status IN ('fetching', 'parsing', 'assets') AND job_id IN (SELECT id FROM import_jobs WHERE status = 'interrupted')"
  ).run()
}

export function cleanupImportCache(): void {
  try {
    rmSync(join(getDataDirectory(), 'imports'), { recursive: true, force: true })
  } catch {
    // ignore cache cleanup failure
  }
}

export async function openMubuDesktop(): Promise<boolean> {
  const candidates: string[] = []
  const env = process.env
  if (env.LOCALAPPDATA) {
    candidates.push(join(env.LOCALAPPDATA, 'Programs', 'Mubu', 'Mubu.exe'))
    candidates.push(join(env.LOCALAPPDATA, 'Mubu', 'Mubu.exe'))
  }
  if (env.ProgramFiles) candidates.push(join(env.ProgramFiles, 'Mubu', 'Mubu.exe'))
  if (env['ProgramFiles(x86)']) candidates.push(join(env['ProgramFiles(x86)'], 'Mubu', 'Mubu.exe'))
  for (const candidate of candidates) {
    try {
      if (existsSync(candidate)) {
        const err = await shell.openPath(candidate)
        if (!err) return true
      }
    } catch {
      // try next candidate
    }
  }
  // 找不到安装路径时尝试打开官网让用户自行打开桌面端
  try {
    await shell.openExternal('https://mubu.com/app')
  } catch {
    // ignore
  }
  return false
}

export { getSetting, setSetting }
