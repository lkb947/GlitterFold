import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type {
  BootstrapData,
  DocumentKind,
  DocumentMeta,
  DocumentMetaPatch,
  DocumentRecord,
  FolderRecord,
  MergeDocumentsInput,
  PMDoc,
  SaveDocumentResult,
  SearchHit
} from '../shared/types'
import { countOutlineNodes, extractSearchEntries, findNodeById } from '../shared/outline'
import { WorkspaceRepo, type CreateDocumentInput } from '../core/repo'
import type { SqlDriver, SqlStatement, SqlValue } from '../core/sqlDriver'

export { cleanDiaryDate, normalizeTags } from '../core/repo'
export type { CreateDocumentInput } from '../core/repo'
export { findNodeById }

class DesktopSqlDriver implements SqlDriver {
  constructor(private readonly db: DatabaseSync) {}

  async exec(sql: string): Promise<void> {
    this.db.exec(sql)
  }

  async run(sql: string, params: SqlValue[] = []): Promise<{ changes: number }> {
    const result = this.db.prepare(sql).run(...(params as any[]))
    return { changes: Number((result as any).changes ?? 0) }
  }

  async get<T = any>(sql: string, params: SqlValue[] = []): Promise<T | undefined> {
    return this.db.prepare(sql).get(...(params as any[])) as T | undefined
  }

  async all<T = any>(sql: string, params: SqlValue[] = []): Promise<T[]> {
    return this.db.prepare(sql).all(...(params as any[])) as T[]
  }

  async runBatch(statements: SqlStatement[]): Promise<void> {
    for (const stmt of statements) {
      this.db.prepare(stmt.sql).run(...((stmt.params ?? []) as any[]))
    }
  }

  async transaction<T>(fn: () => Promise<T>): Promise<T> {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = await fn()
      this.db.exec('COMMIT')
      return result
    } catch (err) {
      try {
        this.db.exec('ROLLBACK')
      } catch {
        // ignore rollback errors
      }
      throw err
    }
  }
}

let db: DatabaseSync | null = null
let repo: WorkspaceRepo | null = null
let dbDir = ''

function getDb(): DatabaseSync {
  if (!db) throw new Error('数据库尚未初始化')
  return db
}

export function getRepo(): WorkspaceRepo {
  if (!repo) throw new Error('数据库尚未初始化')
  return repo
}

export async function initDatabase(dataDir: string): Promise<string> {
  dbDir = dataDir
  mkdirSync(dataDir, { recursive: true })
  const dbPath = join(dataDir, 'app.db')
  db = new DatabaseSync(dbPath)
  db.exec('PRAGMA journal_mode = WAL;')
  db.exec('PRAGMA foreign_keys = OFF;')
  db.exec('PRAGMA synchronous = NORMAL;')
  repo = new WorkspaceRepo(new DesktopSqlDriver(db))
  await repo.init()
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
    repo = null
  }
}

/** 桌面端专用：给仅桌面支持的导入器直接执行同步 SQL 用 */
export function getDatabase(): DatabaseSync {
  return getDb()
}

export function getDataDirectory(): string {
  return dbDir
}

// ---------------------------------------------------------------- workspace API

export async function getBootstrap(extra: {
  backupDir: string
  lastBackupAt: number | null
  appVersion: string
}): Promise<BootstrapData> {
  return getRepo().getBootstrap({ dataDir: dbDir, ...extra })
}

export async function createFolder(parentId: string | null, name: string): Promise<FolderRecord> {
  return getRepo().createFolder(parentId, name)
}

export async function renameFolder(id: string, name: string): Promise<void> {
  return getRepo().renameFolder(id, name)
}

export async function moveFolder(id: string, parentId: string | null): Promise<void> {
  return getRepo().moveFolder(id, parentId)
}

export async function trashFolder(id: string): Promise<void> {
  return getRepo().trashFolder(id)
}

export async function restoreFolder(id: string): Promise<void> {
  return getRepo().restoreFolder(id)
}

export async function purgeFolder(id: string): Promise<void> {
  return getRepo().purgeFolder(id)
}

export async function getSetting(key: string): Promise<string | null> {
  return getRepo().getSetting(key)
}

export async function setSetting(key: string, value: string): Promise<void> {
  return getRepo().setSetting(key, value)
}

export async function insertDocument(input: CreateDocumentInput): Promise<DocumentRecord> {
  return getRepo().insertDocument(input)
}

export async function createDocument(
  folderId: string | null,
  title = '未命名文档',
  options: { kind?: DocumentKind; diaryDate?: string | null; diaryGroup?: string | null; tags?: string[] } = {}
): Promise<DocumentRecord> {
  return getRepo().createDocument(folderId, title, options)
}

export async function createDiary(date: string, title?: string): Promise<DocumentRecord> {
  return getRepo().createDiary(date, title)
}

export async function getDocument(id: string, touch = true): Promise<DocumentRecord | null> {
  return getRepo().getDocument(id, touch)
}

export async function saveDocument(id: string, content: PMDoc, title: string): Promise<SaveDocumentResult> {
  return getRepo().saveDocument(id, content, title)
}

/** 同步保存专路：供 Electron beforeunload 的 sendSync 关闭前落盘用 */
export function saveDocumentSync(id: string, content: PMDoc, title: string): SaveDocumentResult {
  const d = getDb()
  const now = Date.now()
  const cleanTitle = title.trim() || '未命名文档'
  const nodeCount = countOutlineNodes(content)
  d.exec('BEGIN IMMEDIATE')
  try {
    const result = d
      .prepare('UPDATE documents SET title = ?, content_json = ?, updated_at = ?, node_count = ? WHERE id = ?')
      .run(cleanTitle, JSON.stringify(content), now, nodeCount, id)
    if (Number(result.changes) === 0) throw new Error('文档不存在')
    d.prepare('DELETE FROM node_search WHERE doc_id = ?').run(id)
    const insert = d.prepare('INSERT OR REPLACE INTO node_search(doc_id, node_id, text) VALUES (?, ?, ?)')
    for (const entry of extractSearchEntries(content)) {
      insert.run(id, entry.nodeId, entry.text)
    }
    d.exec('COMMIT')
  } catch (err) {
    try {
      d.exec('ROLLBACK')
    } catch {
      // ignore rollback errors
    }
    throw err
  }
  return { updatedAt: now, nodeCount }
}

export async function updateDocumentMeta(id: string, patch: DocumentMetaPatch): Promise<void> {
  return getRepo().updateDocumentMeta(id, patch)
}

export async function trashDocument(id: string): Promise<void> {
  return getRepo().trashDocument(id)
}

export async function restoreDocument(id: string): Promise<void> {
  return getRepo().restoreDocument(id)
}

export async function purgeDocument(id: string): Promise<void> {
  return getRepo().purgeDocument(id)
}

export async function mergeDocuments(input: MergeDocumentsInput): Promise<DocumentRecord> {
  return getRepo().mergeDocuments(input)
}

export async function searchDocuments(query: string): Promise<SearchHit[]> {
  return getRepo().searchDocuments(query)
}

export async function getAllFolders(): Promise<FolderRecord[]> {
  return getRepo().getAllFolders()
}

export async function getAllDocumentsRaw(): Promise<any[]> {
  return getRepo().getAllDocumentsRaw()
}

export async function getAllAssetsRaw(): Promise<any[]> {
  return getRepo().getAllAssetsRaw()
}

export async function replaceAllData(payload: { folders: any[]; documents: any[]; assets: any[] }): Promise<void> {
  return getRepo().replaceAllData(payload)
}

export async function getMetaById(id: string): Promise<DocumentMeta | null> {
  return getRepo().getMetaById(id)
}

export async function findMubuDoc(mubuDocId: string): Promise<DocumentMeta | null> {
  return getRepo().findMubuDoc(mubuDocId)
}

export async function findEdiaryDoc(ediaryId: string): Promise<DocumentMeta | null> {
  return getRepo().findEdiaryDoc(ediaryId)
}
