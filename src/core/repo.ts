import type {
  AssetRecord,
  BootstrapData,
  DocumentKind,
  DocumentMeta,
  DocumentMetaPatch,
  DocumentRecord,
  DocumentSource,
  FolderRecord,
  MergeDocumentsInput,
  PMDoc,
  SaveDocumentResult,
  SearchHit
} from '../shared/types'
import { countOutlineNodes, createEmptyDoc, extractSearchEntries, normalizeSearch } from '../shared/outline'
import { defaultMergedNoteTitle, mergeNoteContents } from './mergeNotes'
import { migrateSchema } from './schema'
import { chunkStatements, randomId, type SqlDriver, type SqlStatement, type SqlValue } from './sqlDriver'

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
    const tag = String(item ?? '').trim().replace(/^#+/, '').trim().slice(0, 40)
    if (!tag) continue
    const key = tag.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(tag)
    if (out.length >= 30) break
  }
  return out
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

function rowToDocRecord(row: any): DocumentRecord {
  let content: PMDoc
  try {
    content = JSON.parse(String(row.content_json)) as PMDoc
  } catch {
    content = createEmptyDoc()
  }
  return { ...rowToDocMeta(row), content }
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

const DOC_META_COLUMNS = `id, folder_id, title, favorite, created_at, updated_at, deleted_at, trash_root_id,
  last_opened_at, source, mubu_doc_id, mubu_version, imported_at, node_count,
  kind, diary_date, diary_group, tags_json, ediary_id`

export class WorkspaceRepo {
  private txDepth = 0

  constructor(private readonly driver: SqlDriver) {}

  async init(): Promise<void> {
    await migrateSchema(this.driver)
  }

  private async tx<T>(fn: () => Promise<T>): Promise<T> {
    if (this.txDepth > 0) return fn()
    this.txDepth += 1
    try {
      return await this.driver.transaction(fn)
    } finally {
      this.txDepth -= 1
    }
  }

  private async runStatementBatches(statements: SqlStatement[], size = 200): Promise<void> {
    for (const chunk of chunkStatements(statements, size)) {
      await this.driver.runBatch(chunk)
    }
  }

  // ---------------------------------------------------------------- settings

  async getSetting(key: string): Promise<string | null> {
    const row = await this.driver.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', [key])
    return row?.value ?? null
  }

  async setSetting(key: string, value: string): Promise<void> {
    await this.driver.run('INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [
      key,
      value
    ])
  }

  // ---------------------------------------------------------------- bootstrap

  async getBootstrap(extra: {
    dataDir: string
    backupDir: string
    lastBackupAt: number | null
    appVersion: string
  }): Promise<BootstrapData> {
    const folders = (await this.driver.all('SELECT * FROM folders ORDER BY sort_order, created_at')).map(rowToFolder)
    const documents = (
      await this.driver.all(`SELECT ${DOC_META_COLUMNS} FROM documents ORDER BY updated_at DESC`)
    ).map(rowToDocMeta)
    return {
      folders,
      documents,
      dataDir: extra.dataDir,
      backupDir: extra.backupDir,
      lastBackupAt: extra.lastBackupAt,
      appVersion: extra.appVersion
    }
  }

  // ---------------------------------------------------------------- folders

  async createFolder(parentId: string | null, name: string): Promise<FolderRecord> {
    if (parentId) {
      const parent = await this.driver.get('SELECT id, deleted_at FROM folders WHERE id = ?', [parentId])
      if (!parent || parent.deleted_at != null) throw new Error('目标文件夹不存在')
    }
    const now = Date.now()
    const sortRow = await this.driver.get<{ m: number }>(
      'SELECT COALESCE(MAX(sort_order), 0) AS m FROM folders WHERE parent_id IS ? AND deleted_at IS NULL',
      [parentId]
    )
    const id = randomId('f')
    await this.driver.run('INSERT INTO folders(id, name, parent_id, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)', [
      id,
      name.trim() || '新建文件夹',
      parentId,
      Number(sortRow?.m ?? 0) + 1000,
      now,
      now
    ])
    return rowToFolder(await this.driver.get('SELECT * FROM folders WHERE id = ?', [id]))
  }

  async renameFolder(id: string, name: string): Promise<void> {
    const clean = name.trim()
    if (!clean) throw new Error('文件夹名称不能为空')
    await this.driver.run('UPDATE folders SET name = ?, updated_at = ? WHERE id = ?', [clean, Date.now(), id])
  }

  private async folderSubtreeIds(id: string): Promise<string[]> {
    const rows = await this.driver.all<{ id: string }>(
      `WITH RECURSIVE sub(id) AS (
         SELECT id FROM folders WHERE id = ?
         UNION ALL
         SELECT f.id FROM folders f JOIN sub s ON f.parent_id = s.id
       ) SELECT id FROM sub`,
      [id]
    )
    return rows.map((r) => r.id)
  }

  async moveFolder(id: string, parentId: string | null): Promise<void> {
    if (id === parentId) throw new Error('不能移动到自身')
    if (parentId) {
      const sub = await this.folderSubtreeIds(id)
      if (sub.includes(parentId)) throw new Error('不能移动到自己的子文件夹')
      const target = await this.driver.get('SELECT id, deleted_at FROM folders WHERE id = ?', [parentId])
      if (!target || target.deleted_at != null) throw new Error('目标文件夹不存在')
    }
    const sortRow = await this.driver.get<{ m: number }>(
      'SELECT COALESCE(MAX(sort_order), 0) AS m FROM folders WHERE parent_id IS ? AND deleted_at IS NULL',
      [parentId]
    )
    await this.driver.run('UPDATE folders SET parent_id = ?, sort_order = ?, updated_at = ? WHERE id = ?', [
      parentId,
      Number(sortRow?.m ?? 0) + 1000,
      Date.now(),
      id
    ])
  }

  async trashFolder(id: string): Promise<void> {
    const ids = await this.folderSubtreeIds(id)
    const now = Date.now()
    const ph = ids.map(() => '?').join(',')
    await this.tx(async () => {
      await this.driver.run(`UPDATE folders SET deleted_at = ?, trash_root_id = ? WHERE id IN (${ph}) AND deleted_at IS NULL`, [
        now,
        id,
        ...ids
      ])
      await this.driver.run(
        `UPDATE documents SET deleted_at = ?, trash_root_id = ? WHERE folder_id IN (${ph}) AND deleted_at IS NULL`,
        [now, id, ...ids]
      )
    })
  }

  async restoreFolder(id: string): Promise<void> {
    const now = Date.now()
    const parentRow = await this.driver.get<{ parent_id: string | null }>('SELECT parent_id FROM folders WHERE id = ?', [id])
    let parentId: string | null = parentRow?.parent_id ?? null
    if (parentId) {
      const parent = await this.driver.get('SELECT id, deleted_at FROM folders WHERE id = ?', [parentId])
      if (!parent || parent.deleted_at != null) parentId = null
    }
    await this.tx(async () => {
      await this.driver.run('UPDATE folders SET deleted_at = NULL, trash_root_id = NULL, updated_at = ? WHERE trash_root_id = ?', [
        now,
        id
      ])
      await this.driver.run('UPDATE folders SET parent_id = ?, updated_at = ? WHERE id = ?', [parentId, now, id])
      await this.driver.run('UPDATE documents SET deleted_at = NULL, trash_root_id = NULL WHERE trash_root_id = ?', [id])
    })
  }

  async purgeFolder(id: string): Promise<void> {
    const ids = await this.folderSubtreeIds(id)
    const ph = ids.map(() => '?').join(',')
    await this.tx(async () => {
      const docIds = (await this.driver.all<{ id: string }>(`SELECT id FROM documents WHERE folder_id IN (${ph})`, ids)).map(
        (r) => String(r.id)
      )
      for (const docId of docIds) {
        await this.driver.run('DELETE FROM node_search WHERE doc_id = ?', [docId])
      }
      await this.driver.run(`DELETE FROM documents WHERE folder_id IN (${ph})`, ids)
      await this.driver.run(`DELETE FROM folders WHERE id IN (${ph})`, ids)
    })
  }

  // ---------------------------------------------------------------- documents

  private buildSearchIndexStatements(docId: string, content: PMDoc): SqlStatement[] {
    const statements: SqlStatement[] = [{ sql: 'DELETE FROM node_search WHERE doc_id = ?', params: [docId] }]
    for (const entry of extractSearchEntries(content)) {
      statements.push({
        sql: 'INSERT OR REPLACE INTO node_search(doc_id, node_id, text) VALUES (?, ?, ?)',
        params: [docId, entry.nodeId, entry.text]
      })
    }
    return statements
  }

  private async rebuildSearchIndex(docId: string, content: PMDoc): Promise<void> {
    await this.runStatementBatches(this.buildSearchIndexStatements(docId, content))
  }

  async insertDocument(input: CreateDocumentInput): Promise<DocumentRecord> {
    const now = Date.now()
    const id = input.id ?? randomId('d')
    const content = input.content ?? createEmptyDoc()
    const createdAt = input.createdAt ?? now
    const updatedAt = input.updatedAt ?? now
    const kind: DocumentKind = input.kind === 'diary' ? 'diary' : 'note'
    const folderId = kind === 'diary' ? null : input.folderId
    const diaryDate = kind === 'diary' ? cleanDiaryDate(input.diaryDate ?? null) : null
    const diaryGroup =
      kind === 'diary' && input.diaryGroup && input.diaryGroup.trim() ? input.diaryGroup.trim().slice(0, 200) : null
    const tags = normalizeTags(input.tags ?? [])
    const fallbackTitle = kind === 'diary' ? '未命名日记' : '未命名文档'
    const title = (input.title ?? fallbackTitle).trim() || fallbackTitle
    await this.tx(async () => {
      await this.driver.run(
        `INSERT INTO documents(id, folder_id, title, content_json, favorite, created_at, updated_at, deleted_at,
          trash_root_id, last_opened_at, source, mubu_doc_id, mubu_version, imported_at, node_count,
          kind, diary_date, diary_group, tags_json, ediary_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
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
        ]
      )
      await this.rebuildSearchIndex(id, content)
    })
    return (await this.getDocument(id, false)) as DocumentRecord
  }

  async createDocument(
    folderId: string | null,
    title = '未命名文档',
    options: { kind?: DocumentKind; diaryDate?: string | null; diaryGroup?: string | null; tags?: string[] } = {}
  ): Promise<DocumentRecord> {
    if (folderId) {
      const folder = await this.driver.get('SELECT id, deleted_at FROM folders WHERE id = ?', [folderId])
      if (!folder || folder.deleted_at != null) throw new Error('目标文件夹不存在')
    }
    return this.insertDocument({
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

  async createDiary(date: string, title?: string): Promise<DocumentRecord> {
    const clean = cleanDiaryDate(date)
    if (!clean) throw new Error('请提供日记日期')
    return this.insertDocument({
      folderId: null,
      title: (title ?? '').trim() || clean,
      content: createEmptyDoc(),
      source: 'local',
      lastOpenedAt: Date.now(),
      kind: 'diary',
      diaryDate: clean
    })
  }

  async getDocument(id: string, touch = true): Promise<DocumentRecord | null> {
    const row = await this.driver.get('SELECT * FROM documents WHERE id = ?', [id])
    if (!row) return null
    if (touch && row.deleted_at == null) {
      await this.driver.run('UPDATE documents SET last_opened_at = ? WHERE id = ?', [Date.now(), id])
    }
    return rowToDocRecord(row)
  }

  async saveDocument(id: string, content: PMDoc, title: string): Promise<SaveDocumentResult> {
    const now = Date.now()
    const cleanTitle = title.trim() || '未命名文档'
    const nodeCount = countOutlineNodes(content)
    await this.tx(async () => {
      const result = await this.driver.run(
        'UPDATE documents SET title = ?, content_json = ?, updated_at = ?, node_count = ? WHERE id = ?',
        [cleanTitle, JSON.stringify(content), now, nodeCount, id]
      )
      if (Number(result.changes) === 0) throw new Error('文档不存在')
      await this.rebuildSearchIndex(id, content)
    })
    return { updatedAt: now, nodeCount }
  }

  async updateDocumentMeta(id: string, patch: DocumentMetaPatch): Promise<void> {
    const sets: string[] = []
    const params: SqlValue[] = []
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
        const folder = await this.driver.get('SELECT id, deleted_at FROM folders WHERE id = ?', [patch.folderId])
        if (!folder || folder.deleted_at != null) throw new Error('目标文件夹不存在')
        const current = await this.driver.get<{ kind: string }>('SELECT kind FROM documents WHERE id = ?', [id])
        if (current?.kind === 'diary' || patch.kind === 'diary') throw new Error('日记不能移动到文件夹')
      }
      sets.push('folder_id = ?')
      params.push(patch.folderId)
    }
    if (!sets.length) return
    sets.push('updated_at = ?')
    params.push(Date.now(), id)
    await this.driver.run(`UPDATE documents SET ${sets.join(', ')} WHERE id = ?`, params)
  }

  async trashDocument(id: string): Promise<void> {
    const now = Date.now()
    await this.driver.run('UPDATE documents SET deleted_at = ?, trash_root_id = ? WHERE id = ? AND deleted_at IS NULL', [
      now,
      id,
      id
    ])
  }

  async restoreDocument(id: string): Promise<void> {
    const row = await this.driver.get<{ folder_id: string | null }>('SELECT folder_id FROM documents WHERE id = ?', [id])
    let folderId: string | null = row?.folder_id ?? null
    if (folderId) {
      const folder = await this.driver.get('SELECT id, deleted_at FROM folders WHERE id = ?', [folderId])
      if (!folder || folder.deleted_at != null) folderId = null
    }
    await this.driver.run(
      'UPDATE documents SET deleted_at = NULL, trash_root_id = NULL, folder_id = ? WHERE id = ? AND trash_root_id = ?',
      [folderId, id, id]
    )
  }

  async purgeDocument(id: string): Promise<void> {
    await this.tx(async () => {
      await this.driver.run('DELETE FROM node_search WHERE doc_id = ?', [id])
      await this.driver.run('DELETE FROM documents WHERE id = ?', [id])
    })
  }

  async mergeDocuments(input: MergeDocumentsInput): Promise<DocumentRecord> {
    const ids: string[] = []
    for (const raw of input.documentIds ?? []) {
      const id = String(raw ?? '').trim()
      if (id && !ids.includes(id)) ids.push(id)
    }
    if (ids.length < 2) throw new Error('请至少选择两篇笔记进行合并')
    const docs: DocumentRecord[] = []
    for (const id of ids) {
      const doc = await this.getDocument(id, false)
      if (!doc || doc.deletedAt != null) throw new Error('要合并的笔记不存在或已被删除')
      docs.push(doc)
    }
    let folderId: string | null
    if (input.folderId !== undefined) {
      folderId = input.folderId
      if (folderId) {
        const folder = await this.driver.get('SELECT id, deleted_at FROM folders WHERE id = ?', [folderId])
        if (!folder || folder.deleted_at != null) throw new Error('目标文件夹不存在')
      }
    } else {
      folderId = docs[0].folderId
      if (folderId) {
        const folder = await this.driver.get('SELECT id, deleted_at FROM folders WHERE id = ?', [folderId])
        if (!folder || folder.deleted_at != null) folderId = null
      }
    }
    const title = (input.title ?? '').trim() || defaultMergedNoteTitle(docs.map((doc) => doc.title))
    const content = mergeNoteContents(docs.map((doc) => ({ title: doc.title, content: doc.content })))
    const tags = normalizeTags(docs.flatMap((doc) => doc.tags))
    let created: DocumentRecord | null = null
    await this.tx(async () => {
      created = await this.insertDocument({ folderId, title, content, source: 'local', tags })
      if (input.trashSources) {
        for (const doc of docs) await this.trashDocument(doc.id)
      }
    })
    return created as unknown as DocumentRecord
  }

  async searchDocuments(query: string): Promise<SearchHit[]> {
    const normalized = normalizeSearch(query)
    if (!normalized) return []
    const escaped = normalized.replace(/[\\%_]/g, (m) => `\\${m}`)
    const pattern = `%${escaped}%`
    const docs = await this.driver.all(
      `SELECT d.id, d.title, d.content_json, d.updated_at
       FROM documents d
       WHERE d.deleted_at IS NULL
         AND (lower(d.title) LIKE ? ESCAPE '\\'
              OR EXISTS (SELECT 1 FROM node_search ns WHERE ns.doc_id = d.id AND ns.text LIKE ? ESCAPE '\\'))
       ORDER BY d.updated_at DESC LIMIT 60`,
      [pattern, pattern]
    )
    const hits: SearchHit[] = []
    for (const doc of docs) {
      const docId = String(doc.id)
      const docTitle = String(doc.title)
      const updatedAt = Number(doc.updated_at)
      const titleMatched = normalizeSearch(docTitle).includes(normalized)
      const nodeRows = await this.driver.all(
        "SELECT node_id, text FROM node_search WHERE doc_id = ? AND text LIKE ? ESCAPE '\\' LIMIT 8",
        [docId, pattern]
      )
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
          const allNodes = await this.driver.get('SELECT node_id FROM node_search WHERE doc_id = ? LIMIT 1', [docId])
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

  // ---------------------------------------------------------------- raw / backup

  async getAllFolders(): Promise<FolderRecord[]> {
    return (await this.driver.all('SELECT * FROM folders ORDER BY sort_order, created_at')).map(rowToFolder)
  }

  async getAllDocumentsRaw(): Promise<any[]> {
    return this.driver.all('SELECT * FROM documents ORDER BY created_at')
  }

  async getAllAssetsRaw(): Promise<any[]> {
    return this.driver.all('SELECT * FROM assets ORDER BY created_at')
  }

  async replaceAllData(payload: { folders: any[]; documents: any[]; assets: any[] }): Promise<void> {
    await this.tx(async () => {
      await this.driver.exec(
        'DELETE FROM node_search; DELETE FROM documents; DELETE FROM folders; DELETE FROM assets; DELETE FROM import_items; DELETE FROM import_jobs;'
      )
      const sets: SqlStatement[] = []
      for (const f of payload.folders) {
        sets.push({
          sql: `INSERT INTO folders(id, name, parent_id, sort_order, created_at, updated_at, deleted_at, trash_root_id)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          params: [f.id, f.name, f.parent_id ?? null, f.sort_order ?? 0, f.created_at, f.updated_at, f.deleted_at ?? null, f.trash_root_id ?? null]
        })
      }
      for (const doc of payload.documents) {
        const kind = doc.kind === 'diary' ? 'diary' : 'note'
        sets.push({
          sql: `INSERT INTO documents(id, folder_id, title, content_json, favorite, created_at, updated_at, deleted_at,
                  trash_root_id, last_opened_at, source, mubu_doc_id, mubu_version, imported_at, node_count,
                  kind, diary_date, diary_group, tags_json, ediary_id)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          params: [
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
          ]
        })
        try {
          sets.push(...this.buildSearchIndexStatements(doc.id, JSON.parse(doc.content_json) as PMDoc))
        } catch {
          // ignore malformed search index source; document content is still restored
        }
      }
      for (const a of payload.assets) {
        sets.push({
          sql: 'INSERT INTO assets(id, sha256, mime, ext, bytes, original_name, source_url, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          params: [a.id, a.sha256, a.mime, a.ext, a.bytes, a.original_name ?? null, a.source_url ?? null, a.created_at]
        })
      }
      await this.runStatementBatches(sets)
    })
  }

  async getMetaById(id: string): Promise<DocumentMeta | null> {
    const row = await this.driver.get(`SELECT ${DOC_META_COLUMNS} FROM documents WHERE id = ?`, [id])
    return row ? rowToDocMeta(row) : null
  }

  async findMubuDoc(mubuDocId: string): Promise<DocumentMeta | null> {
    const row = await this.driver.get(`SELECT ${DOC_META_COLUMNS} FROM documents WHERE mubu_doc_id = ?`, [mubuDocId])
    return row ? rowToDocMeta(row) : null
  }

  async findEdiaryDoc(ediaryId: string): Promise<DocumentMeta | null> {
    const row = await this.driver.get(`SELECT ${DOC_META_COLUMNS} FROM documents WHERE ediary_id = ?`, [ediaryId])
    return row ? rowToDocMeta(row) : null
  }

  // ---------------------------------------------------------------- assets rows

  async getAssetRecord(id: string): Promise<AssetRecord | null> {
    const row = await this.driver.get('SELECT * FROM assets WHERE id = ?', [id])
    return row ? rowToAsset(row) : null
  }

  async findAssetBySha(sha256: string): Promise<AssetRecord | null> {
    const row = await this.driver.get('SELECT * FROM assets WHERE sha256 = ?', [sha256])
    return row ? rowToAsset(row) : null
  }

  async insertAssetRecord(record: AssetRecord, sourceUrl?: string | null): Promise<void> {
    await this.driver.run(
      'INSERT INTO assets(id, sha256, mime, ext, bytes, original_name, source_url, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [
        record.id,
        record.sha256,
        record.mime,
        record.ext,
        record.bytes,
        record.originalName ?? null,
        sourceUrl ?? null,
        record.createdAt
      ]
    )
  }
}
