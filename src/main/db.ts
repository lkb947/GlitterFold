import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type {
  BootstrapData,
  DocumentKind,
  DocumentMeta,
  DocumentMetaPatch,
  DocumentRecord,
  DocumentSource,
  FolderRecord,
  PMDoc,
  SaveDocumentResult,
  SearchHit
} from '../shared/types'
import {
  countOutlineNodes,
  createEmptyDoc,
  extractSearchEntries,
  findNodeById,
  normalizeSearch
} from '../shared/outline'

let db: DatabaseSync | null = null
let dbDir = ''
let txDepth = 0

function getDb(): DatabaseSync {
  if (!db) throw new Error('数据库尚未初始化')
  return db
}

export function initDatabase(dataDir: string): string {
  dbDir = dataDir
  mkdirSync(dataDir, { recursive: true })
  const dbPath = join(dataDir, 'app.db')
  db = new DatabaseSync(dbPath)
  db.exec('PRAGMA journal_mode = WAL;')
  db.exec('PRAGMA foreign_keys = OFF;')
  db.exec('PRAGMA synchronous = NORMAL;')
  migrate()
  return dbPath
}

export function closeDatabase(): void {
  if (db) {
    try {
      db.close()
    } catch {
      // ignore close failures during shutdown
    }
    db = null
  }
}

export function getDatabase(): DatabaseSync {
  return getDb()
}

export function getDataDirectory(): string {
  return dbDir
}

function migrate(): void {
  const d = getDb()
  d.exec(`
    CREATE TABLE IF NOT EXISTS folders (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      parent_id TEXT,
      sort_order REAL NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      deleted_at INTEGER,
      trash_root_id TEXT
    );
    CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY,
      folder_id TEXT,
      title TEXT NOT NULL DEFAULT '未命名文档',
      content_json TEXT NOT NULL,
      favorite INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      deleted_at INTEGER,
      trash_root_id TEXT,
      last_opened_at INTEGER,
      source TEXT NOT NULL DEFAULT 'local',
      mubu_doc_id TEXT,
      mubu_version INTEGER,
      imported_at INTEGER,
      node_count INTEGER NOT NULL DEFAULT 1,
      kind TEXT NOT NULL DEFAULT 'note',
      diary_date TEXT,
      diary_group TEXT,
      tags_json TEXT NOT NULL DEFAULT '[]',
      ediary_id TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_documents_mubu_id
      ON documents(mubu_doc_id) WHERE mubu_doc_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_documents_folder ON documents(folder_id);
    CREATE TABLE IF NOT EXISTS assets (
      id TEXT PRIMARY KEY,
      sha256 TEXT NOT NULL UNIQUE,
      mime TEXT NOT NULL,
      ext TEXT NOT NULL,
      bytes INTEGER NOT NULL,
      original_name TEXT,
      source_url TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS node_search (
      doc_id TEXT NOT NULL,
      node_id TEXT NOT NULL,
      text TEXT NOT NULL,
      PRIMARY KEY (doc_id, node_id)
    );
    CREATE TABLE IF NOT EXISTS import_jobs (
      id TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      status TEXT NOT NULL,
      target_folder_id TEXT,
      target_folder_name TEXT NOT NULL DEFAULT '',
      total INTEGER NOT NULL DEFAULT 0,
      processed INTEGER NOT NULL DEFAULT 0,
      succeeded INTEGER NOT NULL DEFAULT 0,
      skipped INTEGER NOT NULL DEFAULT 0,
      failed INTEGER NOT NULL DEFAULT 0,
      current_item TEXT,
      options_json TEXT,
      error TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      finished_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS import_items (
      id TEXT PRIMARY KEY,
      job_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      source_id TEXT NOT NULL,
      source_name TEXT NOT NULL,
      source_folder_path TEXT,
      target_folder_id TEXT,
      local_doc_id TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      error TEXT,
      warnings_json TEXT,
      sort_order INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_import_items_job ON import_items(job_id);
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `)
  // 旧库兼容：补齐可能缺失的列
  const ensureColumn = (table: string, column: string, ddl: string): void => {
    const cols = d.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]
    if (!cols.some((c) => c.name === column)) d.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`)
  }
  ensureColumn('documents', 'trash_root_id', 'TEXT')
  ensureColumn('documents', 'last_opened_at', 'INTEGER')
  ensureColumn('documents', 'mubu_doc_id', 'TEXT')
  ensureColumn('documents', 'mubu_version', 'INTEGER')
  ensureColumn('documents', 'imported_at', 'INTEGER')
  ensureColumn('documents', 'node_count', 'INTEGER NOT NULL DEFAULT 1')
  ensureColumn('folders', 'trash_root_id', 'TEXT')
  ensureColumn('documents', 'kind', "TEXT NOT NULL DEFAULT 'note'")
  ensureColumn('documents', 'diary_date', 'TEXT')
  ensureColumn('documents', 'diary_group', 'TEXT')
  ensureColumn('documents', 'tags_json', "TEXT NOT NULL DEFAULT '[]'")
  ensureColumn('documents', 'ediary_id', 'TEXT')
  d.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_documents_ediary_id ON documents(ediary_id) WHERE ediary_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_documents_kind_date ON documents(kind, diary_date);
    PRAGMA user_version = 2;
  `)
}

export function withTransaction<T>(fn: () => T): T {
  if (txDepth > 0) return fn()
  const d = getDb()
  d.exec('BEGIN IMMEDIATE')
  txDepth += 1
  try {
    const result = fn()
    d.exec('COMMIT')
    return result
  } catch (err) {
    try {
      d.exec('ROLLBACK')
    } catch {
      // ignore rollback errors
    }
    throw err
  } finally {
    txDepth -= 1
  }
}

export function getSetting(key: string): string | null {
  const row = getDb().prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined
  return row?.value ?? null
}

export function setSetting(key: string, value: string): void {
  getDb()
    .prepare('INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, value)
}

function rowToFolder(row: any): FolderRecord {
  return {
    id: String(row.id),
    name: String(row.name),
    parentId: row.parent_id ? String(row.parent_id) : null,
    sortOrder: Number(row.sort_order),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    deletedAt: row.deleted_at != null ? Number(row.deleted_at) : null,
    trashRootId: row.trash_root_id ? String(row.trash_root_id) : null
  }
}

function rowToDocMeta(row: any): DocumentMeta {
  return {
    id: String(row.id),
    folderId: row.folder_id ? String(row.folder_id) : null,
    title: String(row.title),
    favorite: Boolean(row.favorite),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    deletedAt: row.deleted_at != null ? Number(row.deleted_at) : null,
    trashRootId: row.trash_root_id ? String(row.trash_root_id) : null,
    lastOpenedAt: row.last_opened_at != null ? Number(row.last_opened_at) : null,
    source: (row.source || 'local') as DocumentSource,
    mubuDocId: row.mubu_doc_id ? String(row.mubu_doc_id) : null,
    mubuVersion: row.mubu_version != null ? Number(row.mubu_version) : null,
    importedAt: row.imported_at != null ? Number(row.imported_at) : null,
    nodeCount: Number(row.node_count ?? 0),
    kind: row.kind === 'diary' ? 'diary' : 'note',
    diaryDate: row.diary_date ? String(row.diary_date) : null,
    diaryGroup: row.diary_group ? String(row.diary_group) : null,
    tags: parseTagsJson(row.tags_json),
    ediaryId: row.ediary_id ? String(row.ediary_id) : null
  }
}

function parseTagsJson(raw: unknown): string[] {
  if (typeof raw !== 'string' || !raw.trim()) return []
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.map((t) => String(t).trim()).filter(Boolean)
  } catch {
    return []
  }
}

export function cleanDiaryDate(value: unknown): string | null {
  if (value == null || value === '') return null
  const raw = String(value).trim()
  const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!m) throw new Error('日记日期格式应为 YYYY-MM-DD')
  const year = Number(m[1])
  const month = Number(m[2])
  const day = Number(m[3])
  const d = new Date(year, month - 1, day)
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) {
    throw new Error('日记日期无效')
  }
  return raw
}

export function normalizeTags(tags: unknown): string[] {
  if (!Array.isArray(tags)) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of tags) {
    let tag = String(item ?? '').trim().replace(/^#+/, '').trim().slice(0, 40)
    if (!tag) continue
    const key = tag.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(tag)
    if (out.length >= 30) break
  }
  return out
}

function rowToDocRecord(row: any): DocumentRecord {
  let content: PMDoc
  try {
    content = JSON.parse(String(row.content_json)) as PMDoc
  } catch {
    content = createEmptyDoc()
  }
  return { ...rowToDocMeta(row), content }
}

export function getBootstrap(extra: { backupDir: string; lastBackupAt: number | null; appVersion: string }): BootstrapData {
  const d = getDb()
  const folders = (d.prepare('SELECT * FROM folders ORDER BY sort_order, created_at').all() as any[]).map(rowToFolder)
  const documents = (
    d
      .prepare(
        `SELECT id, folder_id, title, favorite, created_at, updated_at, deleted_at, trash_root_id,
                last_opened_at, source, mubu_doc_id, mubu_version, imported_at, node_count,
                kind, diary_date, diary_group, tags_json, ediary_id
         FROM documents ORDER BY updated_at DESC`
      )
      .all() as any[]
  ).map(rowToDocMeta)
  return { folders, documents, dataDir: dbDir, backupDir: extra.backupDir, lastBackupAt: extra.lastBackupAt, appVersion: extra.appVersion }
}

export function createFolder(parentId: string | null, name: string): FolderRecord {
  const d = getDb()
  if (parentId) {
    const parent = d.prepare('SELECT id, deleted_at FROM folders WHERE id = ?').get(parentId) as any
    if (!parent || parent.deleted_at != null) throw new Error('目标文件夹不存在')
  }
  const now = Date.now()
  const sort = (
    d
      .prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM folders WHERE parent_id IS ? AND deleted_at IS NULL')
      .get(parentId) as { m: number }
  ).m
  const id = `f_${randomUUID().replace(/-/g, '').slice(0, 16)}`
  d.prepare(
    'INSERT INTO folders(id, name, parent_id, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(id, name.trim() || '新建文件夹', parentId, sort + 1000, now, now)
  return rowToFolder(d.prepare('SELECT * FROM folders WHERE id = ?').get(id))
}

export function renameFolder(id: string, name: string): void {
  const clean = name.trim()
  if (!clean) throw new Error('文件夹名称不能为空')
  getDb().prepare('UPDATE folders SET name = ?, updated_at = ? WHERE id = ?').run(clean, Date.now(), id)
}

function folderSubtreeIds(id: string): string[] {
  const rows = getDb()
    .prepare(
      `WITH RECURSIVE sub(id) AS (
         SELECT id FROM folders WHERE id = ?
         UNION ALL
         SELECT f.id FROM folders f JOIN sub s ON f.parent_id = s.id
       ) SELECT id FROM sub`
    )
    .all(id) as { id: string }[]
  return rows.map((r) => r.id)
}

export function moveFolder(id: string, parentId: string | null): void {
  if (id === parentId) throw new Error('不能移动到自身')
  if (parentId) {
    const sub = folderSubtreeIds(id)
    if (sub.includes(parentId)) throw new Error('不能移动到自己的子文件夹')
    const target = getDb().prepare('SELECT id, deleted_at FROM folders WHERE id = ?').get(parentId) as any
    if (!target || target.deleted_at != null) throw new Error('目标文件夹不存在')
  }
  const d = getDb()
  const sort = (
    d
      .prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM folders WHERE parent_id IS ? AND deleted_at IS NULL')
      .get(parentId) as { m: number }
  ).m
  d.prepare('UPDATE folders SET parent_id = ?, sort_order = ?, updated_at = ? WHERE id = ?').run(
    parentId,
    sort + 1000,
    Date.now(),
    id
  )
}

export function trashFolder(id: string): void {
  const d = getDb()
  const ids = folderSubtreeIds(id)
  const now = Date.now()
  withTransaction(() => {
    const ph = ids.map(() => '?').join(',')
    d.prepare(
      `UPDATE folders SET deleted_at = ?, trash_root_id = ? WHERE id IN (${ph}) AND deleted_at IS NULL`
    ).run(now, id, ...ids)
    d.prepare(
      `UPDATE documents SET deleted_at = ?, trash_root_id = ? WHERE folder_id IN (${ph}) AND deleted_at IS NULL`
    ).run(now, id, ...ids)
  })
}

export function restoreFolder(id: string): void {
  const d = getDb()
  const now = Date.now()
  const parentRow = d.prepare('SELECT parent_id FROM folders WHERE id = ?').get(id) as any
  let parentId: string | null = parentRow?.parent_id ?? null
  if (parentId) {
    const parent = d.prepare('SELECT id, deleted_at FROM folders WHERE id = ?').get(parentId) as any
    if (!parent || parent.deleted_at != null) parentId = null
  }
  withTransaction(() => {
    d.prepare('UPDATE folders SET deleted_at = NULL, trash_root_id = NULL, updated_at = ? WHERE trash_root_id = ?').run(now, id)
    d.prepare('UPDATE folders SET parent_id = ?, updated_at = ? WHERE id = ?').run(parentId, now, id)
    d.prepare('UPDATE documents SET deleted_at = NULL, trash_root_id = NULL WHERE trash_root_id = ?').run(id)
  })
}

export function purgeFolder(id: string): void {
  const d = getDb()
  const ids = folderSubtreeIds(id)
  const ph = ids.map(() => '?').join(',')
  withTransaction(() => {
    const docIds = (d.prepare(`SELECT id FROM documents WHERE folder_id IN (${ph})`).all(...ids) as any[]).map((r) => String(r.id))
    for (const docId of docIds) {
      d.prepare('DELETE FROM node_search WHERE doc_id = ?').run(docId)
    }
    d.prepare(`DELETE FROM documents WHERE folder_id IN (${ph})`).run(...ids)
    d.prepare(`DELETE FROM folders WHERE id IN (${ph})`).run(...ids)
  })
}

export interface CreateDocumentInput {
  id?: string
  folderId: string | null
  title?: string
  content?: PMDoc
  favorite?: boolean
  source?: DocumentSource
  mubuDocId?: string | null
  mubuVersion?: number | null
  importedAt?: number | null
  createdAt?: number
  updatedAt?: number
  lastOpenedAt?: number | null
  deletedAt?: number | null
  trashRootId?: string | null
  kind?: DocumentKind
  diaryDate?: string | null
  diaryGroup?: string | null
  tags?: string[]
  ediaryId?: string | null
}

function rebuildSearchIndex(docId: string, content: PMDoc): void {
  const d = getDb()
  d.prepare('DELETE FROM node_search WHERE doc_id = ?').run(docId)
  const insert = d.prepare('INSERT OR REPLACE INTO node_search(doc_id, node_id, text) VALUES (?, ?, ?)')
  for (const entry of extractSearchEntries(content)) {
    insert.run(docId, entry.nodeId, entry.text)
  }
}

export function insertDocument(input: CreateDocumentInput): DocumentRecord {
  const d = getDb()
  const now = Date.now()
  const id = input.id ?? `d_${randomUUID().replace(/-/g, '').slice(0, 16)}`
  const content = input.content ?? createEmptyDoc()
  const createdAt = input.createdAt ?? now
  const updatedAt = input.updatedAt ?? now
  const kind: DocumentKind = input.kind === 'diary' ? 'diary' : 'note'
  const folderId = kind === 'diary' ? null : input.folderId
  const diaryDate = kind === 'diary' ? cleanDiaryDate(input.diaryDate ?? null) : null
  const diaryGroup = kind === 'diary' && input.diaryGroup && input.diaryGroup.trim() ? input.diaryGroup.trim().slice(0, 200) : null
  const tags = normalizeTags(input.tags ?? [])
  const fallbackTitle = kind === 'diary' ? '未命名日记' : '未命名文档'
  const title = (input.title ?? fallbackTitle).trim() || fallbackTitle
  withTransaction(() => {
    d.prepare(
      `INSERT INTO documents(id, folder_id, title, content_json, favorite, created_at, updated_at, deleted_at,
        trash_root_id, last_opened_at, source, mubu_doc_id, mubu_version, imported_at, node_count,
        kind, diary_date, diary_group, tags_json, ediary_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      folderId,
      title,
      JSON.stringify(content),
      input.favorite ? 1 : 0,
      createdAt,
      updatedAt,
      input.deletedAt ?? null,
      input.trashRootId ?? null,
      input.lastOpenedAt ?? null,
      input.source ?? 'local',
      input.mubuDocId ?? null,
      input.mubuVersion ?? null,
      input.importedAt ?? null,
      countOutlineNodes(content),
      kind,
      diaryDate,
      diaryGroup,
      JSON.stringify(tags),
      input.ediaryId ?? null
    )
    rebuildSearchIndex(id, content)
  })
  return getDocument(id, false) as DocumentRecord
}

export function createDocument(
  folderId: string | null,
  title = '未命名文档',
  options: { kind?: DocumentKind; diaryDate?: string | null; diaryGroup?: string | null; tags?: string[] } = {}
): DocumentRecord {
  if (folderId) {
    const folder = getDb().prepare('SELECT id, deleted_at FROM folders WHERE id = ?').get(folderId) as any
    if (!folder || folder.deleted_at != null) throw new Error('目标文件夹不存在')
  }
  return insertDocument({
    folderId,
    title: (title ?? '').trim() || (options.kind === 'diary' ? '未命名日记' : '未命名文档'),
    content: createEmptyDoc(),
    source: 'local',
    lastOpenedAt: Date.now(),
    kind: options.kind,
    diaryDate: options.diaryDate ?? null,
    diaryGroup: options.diaryGroup ?? null,
    tags: options.tags
  })
}

export function createDiary(date: string, title?: string): DocumentRecord {
  const clean = cleanDiaryDate(date)
  if (!clean) throw new Error('请提供日记日期')
  return insertDocument({
    folderId: null,
    title: (title ?? '').trim() || clean,
    content: createEmptyDoc(),
    source: 'local',
    lastOpenedAt: Date.now(),
    kind: 'diary',
    diaryDate: clean
  })
}

export function getDocument(id: string, touch = true): DocumentRecord | null {
  const d = getDb()
  const row = d.prepare('SELECT * FROM documents WHERE id = ?').get(id) as any
  if (!row) return null
  if (touch && row.deleted_at == null) {
    d.prepare('UPDATE documents SET last_opened_at = ? WHERE id = ?').run(Date.now(), id)
  }
  return rowToDocRecord(row)
}

export function saveDocument(id: string, content: PMDoc, title: string): SaveDocumentResult {
  const d = getDb()
  const now = Date.now()
  const cleanTitle = title.trim() || '未命名文档'
  const nodeCount = countOutlineNodes(content)
  withTransaction(() => {
    const result = d
      .prepare('UPDATE documents SET title = ?, content_json = ?, updated_at = ?, node_count = ? WHERE id = ?')
      .run(cleanTitle, JSON.stringify(content), now, nodeCount, id)
    if (Number(result.changes) === 0) throw new Error('文档不存在')
    rebuildSearchIndex(id, content)
  })
  return { updatedAt: now, nodeCount }
}

export function updateDocumentMeta(id: string, patch: DocumentMetaPatch): void {
  const d = getDb()
  const sets: string[] = []
  const params: any[] = []
  if (patch.title !== undefined) {
    const clean = patch.title.trim() || '未命名文档'
    sets.push('title = ?')
    params.push(clean)
  }
  if (patch.favorite !== undefined) {
    sets.push('favorite = ?')
    params.push(patch.favorite ? 1 : 0)
  }
  if (patch.kind !== undefined) {
    if (patch.kind !== 'note' && patch.kind !== 'diary') throw new Error('文档类型无效')
    sets.push('kind = ?')
    params.push(patch.kind)
    if (patch.kind === 'diary') {
      sets.push('folder_id = ?')
      params.push(null)
    }
  }
  if (patch.diaryDate !== undefined) {
    sets.push('diary_date = ?')
    params.push(cleanDiaryDate(patch.diaryDate))
  }
  if (patch.diaryGroup !== undefined) {
    const group = patch.diaryGroup == null ? null : String(patch.diaryGroup).trim().slice(0, 200) || null
    sets.push('diary_group = ?')
    params.push(group)
  }
  if (patch.tags !== undefined) {
    sets.push('tags_json = ?')
    params.push(JSON.stringify(normalizeTags(patch.tags)))
  }
  if (patch.folderId !== undefined) {
    if (patch.folderId) {
      const folder = d.prepare('SELECT id, deleted_at FROM folders WHERE id = ?').get(patch.folderId) as any
      if (!folder || folder.deleted_at != null) throw new Error('目标文件夹不存在')
      const current = d.prepare('SELECT kind FROM documents WHERE id = ?').get(id) as any
      if (current?.kind === 'diary' || patch.kind === 'diary') throw new Error('日记不能移动到文件夹')
    }
    sets.push('folder_id = ?')
    params.push(patch.folderId)
  }
  if (!sets.length) return
  sets.push('updated_at = ?')
  params.push(Date.now(), id)
  d.prepare(`UPDATE documents SET ${sets.join(', ')} WHERE id = ?`).run(...params)
}

export function trashDocument(id: string): void {
  const now = Date.now()
  getDb().prepare('UPDATE documents SET deleted_at = ?, trash_root_id = ? WHERE id = ? AND deleted_at IS NULL').run(now, id, id)
}

export function restoreDocument(id: string): void {
  const d = getDb()
  const row = d.prepare('SELECT folder_id FROM documents WHERE id = ?').get(id) as any
  let folderId: string | null = row?.folder_id ?? null
  if (folderId) {
    const folder = d.prepare('SELECT id, deleted_at FROM folders WHERE id = ?').get(folderId) as any
    if (!folder || folder.deleted_at != null) folderId = null
  }
  d.prepare('UPDATE documents SET deleted_at = NULL, trash_root_id = NULL, folder_id = ? WHERE id = ? AND trash_root_id = ?').run(
    folderId,
    id,
    id
  )
}

export function purgeDocument(id: string): void {
  const d = getDb()
  withTransaction(() => {
    d.prepare('DELETE FROM node_search WHERE doc_id = ?').run(id)
    d.prepare('DELETE FROM documents WHERE id = ?').run(id)
  })
}

export function searchDocuments(query: string): SearchHit[] {
  const normalized = normalizeSearch(query)
  if (!normalized) return []
  const escaped = normalized.replace(/[\\%_]/g, (m) => `\\${m}`)
  const pattern = `%${escaped}%`
  const d = getDb()
  const docs = d
    .prepare(
      `SELECT d.id, d.title, d.content_json, d.updated_at
       FROM documents d
       WHERE d.deleted_at IS NULL
         AND (lower(d.title) LIKE ? ESCAPE '\\'
              OR EXISTS (SELECT 1 FROM node_search ns WHERE ns.doc_id = d.id AND ns.text LIKE ? ESCAPE '\\'))
       ORDER BY d.updated_at DESC LIMIT 60`
    )
    .all(pattern, pattern) as any[]
  const nodeStmt = d.prepare("SELECT node_id, text FROM node_search WHERE doc_id = ? AND text LIKE ? ESCAPE '\\' LIMIT 8")
  const hits: SearchHit[] = []
  for (const doc of docs) {
    const docId = String(doc.id)
    const docTitle = String(doc.title)
    const updatedAt = Number(doc.updated_at)
    const titleMatched = normalizeSearch(docTitle).includes(normalized)
    const nodeRows = nodeStmt.all(docId, pattern) as any[]
    let firstNodeId = ''
    if (!nodeRows.length || titleMatched) {
      try {
        const content = JSON.parse(String(doc.content_json)) as PMDoc
        const first = content.content?.find((n) => n.type === 'outlineNode')
        firstNodeId = String(first?.attrs?.id || '')
      } catch {
        firstNodeId = ''
      }
    }
    if (titleMatched) {
      let nodeId = firstNodeId
      if (!nodeId) {
        const allNodes = d.prepare('SELECT node_id FROM node_search WHERE doc_id = ? LIMIT 1').get(docId) as any
        nodeId = String(allNodes?.node_id || '')
      }
      hits.push({ docId, docTitle, nodeId, snippet: `标题：${docTitle}`, updatedAt })
    }
    for (const row of nodeRows) {
      const text = String(row.text)
      const idx = text.indexOf(normalized)
      const start = Math.max(0, idx - 28)
      const end = Math.min(text.length, idx + normalized.length + 46)
      const snippet = `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`
      hits.push({ docId, docTitle, nodeId: String(row.node_id), snippet, updatedAt })
    }
    if (hits.length >= 80) break
  }
  return hits.slice(0, 80)
}

export function getAllFolders(): FolderRecord[] {
  return (getDb().prepare('SELECT * FROM folders ORDER BY sort_order, created_at').all() as any[]).map(rowToFolder)
}

export function getAllDocumentsRaw(): any[] {
  return getDb().prepare('SELECT * FROM documents ORDER BY created_at').all() as any[]
}

export function getAllAssetsRaw(): any[] {
  return getDb().prepare('SELECT * FROM assets ORDER BY created_at').all() as any[]
}

export function replaceAllData(payload: {
  folders: any[]
  documents: any[]
  assets: any[]
}): void {
  const d = getDb()
  withTransaction(() => {
    d.exec('DELETE FROM node_search; DELETE FROM documents; DELETE FROM folders; DELETE FROM assets; DELETE FROM import_items; DELETE FROM import_jobs;')
    const insF = d.prepare(
      `INSERT INTO folders(id, name, parent_id, sort_order, created_at, updated_at, deleted_at, trash_root_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    for (const f of payload.folders) {
      insF.run(f.id, f.name, f.parent_id ?? null, f.sort_order ?? 0, f.created_at, f.updated_at, f.deleted_at ?? null, f.trash_root_id ?? null)
    }
    const insD = d.prepare(
      `INSERT INTO documents(id, folder_id, title, content_json, favorite, created_at, updated_at, deleted_at,
        trash_root_id, last_opened_at, source, mubu_doc_id, mubu_version, imported_at, node_count,
        kind, diary_date, diary_group, tags_json, ediary_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    for (const doc of payload.documents) {
      const kind = doc.kind === 'diary' ? 'diary' : 'note'
      insD.run(
        doc.id,
        kind === 'diary' ? null : (doc.folder_id ?? null),
        doc.title,
        doc.content_json,
        doc.favorite ?? 0,
        doc.created_at,
        doc.updated_at,
        doc.deleted_at ?? null,
        doc.trash_root_id ?? null,
        doc.last_opened_at ?? null,
        doc.source ?? 'local',
        doc.mubu_doc_id ?? null,
        doc.mubu_version ?? null,
        doc.imported_at ?? null,
        doc.node_count ?? 0,
        kind,
        kind === 'diary' ? (doc.diary_date ?? null) : null,
        kind === 'diary' ? (doc.diary_group ?? null) : null,
        typeof doc.tags_json === 'string' ? doc.tags_json : JSON.stringify(normalizeTags(doc.tags ?? [])),
        doc.ediary_id ?? null
      )
      try {
        rebuildSearchIndex(doc.id, JSON.parse(doc.content_json) as PMDoc)
      } catch {
        // ignore malformed search index source; document content is still restored
      }
    }
    const insA = d.prepare(
      'INSERT INTO assets(id, sha256, mime, ext, bytes, original_name, source_url, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    )
    for (const a of payload.assets) {
      insA.run(a.id, a.sha256, a.mime, a.ext, a.bytes, a.original_name ?? null, a.source_url ?? null, a.created_at)
    }
  })
}

export function getMetaById(id: string): DocumentMeta | null {
  const row = getDb()
    .prepare(
      `SELECT id, folder_id, title, favorite, created_at, updated_at, deleted_at, trash_root_id,
              last_opened_at, source, mubu_doc_id, mubu_version, imported_at, node_count,
                kind, diary_date, diary_group, tags_json, ediary_id
       FROM documents WHERE id = ?`
    )
    .get(id) as any
  return row ? rowToDocMeta(row) : null
}

export function findMubuDoc(mubuDocId: string): DocumentMeta | null {
  const row = getDb()
    .prepare(
      `SELECT id, folder_id, title, favorite, created_at, updated_at, deleted_at, trash_root_id,
              last_opened_at, source, mubu_doc_id, mubu_version, imported_at, node_count,
                kind, diary_date, diary_group, tags_json, ediary_id
       FROM documents WHERE mubu_doc_id = ?`
    )
    .get(mubuDocId) as any
  return row ? rowToDocMeta(row) : null
}

export function findEdiaryDoc(ediaryId: string): DocumentMeta | null {
  const row = getDb()
    .prepare(
      `SELECT id, folder_id, title, favorite, created_at, updated_at, deleted_at, trash_root_id,
              last_opened_at, source, mubu_doc_id, mubu_version, imported_at, node_count, kind, diary_date,
              diary_group, tags_json, ediary_id
       FROM documents WHERE ediary_id = ?`
    )
    .get(ediaryId) as any
  return row ? rowToDocMeta(row) : null
}

// re-export to avoid unused import warnings in some builds
export { findNodeById }
