export type MarkAttrs = Record<string, unknown> | undefined

export interface PMMark {
  type: string
  attrs?: Record<string, unknown>
}

export interface PMNode {
  type: string
  attrs?: Record<string, unknown>
  content?: PMNode[]
  marks?: PMMark[]
  text?: string
}

export interface PMDoc extends PMNode {
  type: 'doc'
}

export type OutlineKind = 'text' | 'code' | 'image' | 'table' | 'quote'

export interface FolderRecord {
  id: string
  name: string
  parentId: string | null
  sortOrder: number
  createdAt: number
  updatedAt: number
  deletedAt: number | null
  trashRootId: string | null
}

export type DocumentKind = 'note' | 'diary'

export type DocumentSource = 'local' | 'mubu' | 'file' | 'ediary'

export interface DocumentMeta {
  id: string
  folderId: string | null
  title: string
  favorite: boolean
  createdAt: number
  updatedAt: number
  deletedAt: number | null
  trashRootId: string | null
  lastOpenedAt: number | null
  source: DocumentSource
  mubuDocId: string | null
  mubuVersion: number | null
  importedAt: number | null
  nodeCount: number
  kind: DocumentKind
  diaryDate: string | null
  diaryGroup: string | null
  tags: string[]
  ediaryId: string | null
}

export interface DocumentRecord extends DocumentMeta {
  content: PMDoc
}

export interface DocumentMetaPatch {
  title?: string
  favorite?: boolean
  folderId?: string | null
  kind?: DocumentKind
  diaryDate?: string | null
  diaryGroup?: string | null
  tags?: string[]
}

export interface BootstrapData {
  folders: FolderRecord[]
  documents: DocumentMeta[]
  dataDir: string
  backupDir: string
  lastBackupAt: number | null
  appVersion: string
}

export interface SearchHit {
  docId: string
  docTitle: string
  nodeId: string
  snippet: string
  updatedAt: number
}

export interface AssetRecord {
  id: string
  sha256: string
  mime: string
  ext: string
  bytes: number
  originalName: string | null
  createdAt: number
}

export interface SaveDocumentResult {
  updatedAt: number
  nodeCount: number
}

export interface MubuDetectResult {
  available: boolean
  accountName?: string
  reason?: string
  storageFound?: boolean
}

export interface MubuEntry {
  kind: 'folder' | 'doc'
  id: string
  name: string
  encrypted?: boolean
  children?: MubuEntry[]
}

export interface MubuTree {
  accountName?: string
  entries: MubuEntry[]
  folderCount: number
  docCount: number
}

export interface MubuStartParams {
  selectedFolderIds: string[]
  selectedDocIds: string[]
  targetFolderName: string
  asCopy?: boolean
}

export interface EdiaryDetectResult {
  available: boolean
  exePath?: string
  version?: string
  supported: boolean
  edfFiles: string[]
  reason?: string
}

export interface EdiaryEntry {
  kind: 'folder' | 'diary' | 'doc'
  id: string
  name: string
  date?: string | null
  tags?: string[]
  format?: string | null
  children?: EdiaryEntry[]
}

export interface EdiaryTree {
  edfPath: string
  fileName: string
  guid: string | null
  encrypted: boolean
  entries: EdiaryEntry[]
  diaryCount: number
  docCount: number
  tags: string[]
}

export interface EdiaryOpenParams {
  exePath: string
  edfPath: string
  password?: string
}

export interface EdiaryStartParams {
  exePath: string
  edfPath: string
  password?: string
  selectedDiaryIds: string[]
  selectedDocIds: string[]
  targetFolderName: string
  asCopy?: boolean
}

export interface ImportItemView {
  id: string
  kind: 'doc' | 'folder'
  sourceId: string
  sourceName: string
  status: 'pending' | 'fetching' | 'parsing' | 'assets' | 'done' | 'failed' | 'skipped'
  error: string | null
  localDocId: string | null
  warnings: string[]
}

export type ImportJobStatus =
  | 'pending'
  | 'running'
  | 'paused'
  | 'canceled'
  | 'completed'
  | 'failed'
  | 'interrupted'

export type ImportProvider = 'mubu' | 'files' | 'ediary' | 'ediary-files'

export interface ImportJobView {
  id: string
  provider: ImportProvider
  status: ImportJobStatus
  targetFolderId: string | null
  targetFolderName: string
  total: number
  processed: number
  succeeded: number
  skipped: number
  failed: number
  currentItem: string | null
  items: ImportItemView[]
  createdAt: number
  finishedAt: number | null
  error: string | null
}

export type ExportFormat = 'md' | 'opml' | 'json'

export interface FileImportReport {
  job: ImportJobView
  firstDocId: string | null
}

export interface MergeDocumentsInput {
  documentIds: string[]
  title?: string
  folderId?: string | null
  trashSources?: boolean
}

export interface GlitterFoldApi {
  workspace: {
    bootstrap(): Promise<BootstrapData>
    createFolder(parentId: string | null, name: string): Promise<FolderRecord>
    renameFolder(id: string, name: string): Promise<void>
    moveFolder(id: string, parentId: string | null): Promise<void>
    trashFolder(id: string): Promise<void>
    restoreFolder(id: string): Promise<void>
    purgeFolder(id: string): Promise<void>
    createDocument(folderId: string | null, title?: string): Promise<DocumentRecord>
    createDiary(date: string, title?: string): Promise<DocumentRecord>
    getDocument(id: string): Promise<DocumentRecord | null>
    saveDocument(id: string, content: PMDoc, title: string): Promise<SaveDocumentResult>
    saveDocumentSync(id: string, content: PMDoc, title: string): boolean
    updateDocumentMeta(id: string, patch: DocumentMetaPatch): Promise<void>
    trashDocument(id: string): Promise<void>
    restoreDocument(id: string): Promise<void>
    purgeDocument(id: string): Promise<void>
    mergeDocuments(input: MergeDocumentsInput): Promise<DocumentRecord>
    search(query: string): Promise<SearchHit[]>
    contentToMarkdown(content: PMDoc): Promise<string>
    markdownToContent(markdown: string): Promise<{ content: PMDoc; warnings: string[] }>
  }
  assets: {
    pickImages(): Promise<AssetRecord[]>
    saveBase64(base64: string, originalName?: string): Promise<AssetRecord>
  }
  exporter: {
    exportDocument(id: string, format: ExportFormat): Promise<string | null>
    saveBinary(defaultName: string, dataUrlOrBase64: string): Promise<string | null>
    backupAll(): Promise<string | null>
    restoreBackup(): Promise<boolean>
    openDataDir(): Promise<void>
    cleanupImportCache(): Promise<void>
  }
  importer: {
    mubuDetect(): Promise<MubuDetectResult>
    mubuLogin(): Promise<boolean>
    mubuFetchTree(): Promise<MubuTree>
    mubuStart(params: MubuStartParams): Promise<ImportJobView>
    mubuGetJob(id: string): Promise<ImportJobView | null>
    mubuResumeJob(id: string): Promise<ImportJobView>
    mubuRetryFailed(id: string): Promise<ImportJobView>
    mubuPauseJob(id: string): Promise<void>
    mubuCancelJob(id: string): Promise<void>
    mubuLatestJob(): Promise<ImportJobView | null>
    importFiles(): Promise<FileImportReport | null>
    openMubu(): Promise<boolean>
    ediaryDetect(): Promise<EdiaryDetectResult>
    ediaryPickExe(): Promise<string | null>
    ediaryPickFile(): Promise<string | null>
    ediaryFetchTree(params: EdiaryOpenParams): Promise<EdiaryTree>
    ediaryStart(params: EdiaryStartParams): Promise<ImportJobView>
    ediaryGetJob(id: string): Promise<ImportJobView | null>
    ediaryResumeJob(id: string, password?: string): Promise<ImportJobView>
    ediaryRetryFailed(id: string, password?: string): Promise<ImportJobView>
    ediaryPauseJob(id: string): Promise<void>
    ediaryCancelJob(id: string): Promise<void>
    ediaryLatestJob(): Promise<ImportJobView | null>
    importEdiaryFiles(): Promise<FileImportReport | null>
    importEdiaryFolder(): Promise<FileImportReport | null>
  }
}
