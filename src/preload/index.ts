import { contextBridge, ipcRenderer } from 'electron'
import type { EdiaryOpenParams, EdiaryStartParams, ExportFormat, GlitterFoldApi, MubuStartParams, PMDoc } from '../shared/types'

const invoke = (channel: string, ...args: unknown[]): Promise<any> => ipcRenderer.invoke(channel, ...args)

const api: GlitterFoldApi = {
  workspace: {
    bootstrap: () => invoke('workspace:bootstrap'),
    createFolder: (parentId, name) => invoke('workspace:createFolder', parentId, name),
    renameFolder: (id, name) => invoke('workspace:renameFolder', id, name),
    moveFolder: (id, parentId) => invoke('workspace:moveFolder', id, parentId),
    trashFolder: (id) => invoke('workspace:trashFolder', id),
    restoreFolder: (id) => invoke('workspace:restoreFolder', id),
    purgeFolder: (id) => invoke('workspace:purgeFolder', id),
    createDocument: (folderId, title) => invoke('workspace:createDocument', folderId, title),
    createDiary: (date, title) => invoke('workspace:createDiary', date, title),
    getDocument: (id) => invoke('workspace:getDocument', id),
    saveDocument: (id, content: PMDoc, title: string) => invoke('workspace:saveDocument', id, content, title),
    saveDocumentSync: (id, content: PMDoc, title: string) => {
      try {
        return ipcRenderer.sendSync('workspace:saveSync', id, content, title) === true
      } catch {
        return false
      }
    },
    updateDocumentMeta: (id, patch) => invoke('workspace:updateDocumentMeta', id, patch),
    trashDocument: (id) => invoke('workspace:trashDocument', id),
    restoreDocument: (id) => invoke('workspace:restoreDocument', id),
    purgeDocument: (id) => invoke('workspace:purgeDocument', id),
    mergeDocuments: (input) => invoke('workspace:mergeDocuments', input),
    search: (query) => invoke('workspace:search', query),
    contentToMarkdown: (content: PMDoc) => invoke('workspace:contentToMarkdown', content),
    markdownToContent: (markdown: string) => invoke('workspace:markdownToContent', markdown)
  },
  assets: {
    pickImages: () => invoke('assets:pickImages'),
    saveBase64: (base64, originalName) => invoke('assets:saveBase64', base64, originalName)
  },
  exporter: {
    exportDocument: (id, format: ExportFormat) => invoke('exporter:exportDocument', id, format),
    saveBinary: (defaultName: string, dataUrlOrBase64: string) => invoke('exporter:saveBinary', defaultName, dataUrlOrBase64),
    backupAll: () => invoke('exporter:backupAll'),
    restoreBackup: () => invoke('exporter:restoreBackup'),
    openDataDir: () => invoke('exporter:openDataDir'),
    cleanupImportCache: () => invoke('exporter:cleanupImportCache')
  },
  importer: {
    mubuDetect: () => invoke('importer:mubuDetect'),
    mubuLogin: () => invoke('importer:mubuLogin'),
    mubuFetchTree: () => invoke('importer:mubuFetchTree'),
    mubuStart: (params: MubuStartParams) => invoke('importer:mubuStart', params),
    mubuGetJob: (id) => invoke('importer:mubuGetJob', id),
    mubuResumeJob: (id) => invoke('importer:mubuResumeJob', id),
    mubuRetryFailed: (id) => invoke('importer:mubuRetryFailed', id),
    mubuPauseJob: (id) => invoke('importer:mubuPauseJob', id),
    mubuCancelJob: (id) => invoke('importer:mubuCancelJob', id),
    mubuLatestJob: () => invoke('importer:mubuLatestJob'),
    importFiles: () => invoke('importer:importFiles'),
    openMubu: () => invoke('importer:openMubu'),
    ediaryDetect: () => invoke('importer:ediaryDetect'),
    ediaryPickExe: () => invoke('importer:ediaryPickExe'),
    ediaryPickFile: () => invoke('importer:ediaryPickFile'),
    ediaryFetchTree: (params: EdiaryOpenParams) => invoke('importer:ediaryFetchTree', params),
    ediaryStart: (params: EdiaryStartParams) => invoke('importer:ediaryStart', params),
    ediaryGetJob: (id) => invoke('importer:ediaryGetJob', id),
    ediaryResumeJob: (id, password) => invoke('importer:ediaryResumeJob', id, password),
    ediaryRetryFailed: (id, password) => invoke('importer:ediaryRetryFailed', id, password),
    ediaryPauseJob: (id) => invoke('importer:ediaryPauseJob', id),
    ediaryCancelJob: (id) => invoke('importer:ediaryCancelJob', id),
    ediaryLatestJob: () => invoke('importer:ediaryLatestJob'),
    importEdiaryFiles: () => invoke('importer:importEdiaryFiles'),
    importEdiaryFolder: () => invoke('importer:importEdiaryFolder')
  }
}

contextBridge.exposeInMainWorld('glitterfold', api)
