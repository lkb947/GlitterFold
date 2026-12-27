import { app, BrowserWindow, dialog, ipcMain, Menu, protocol, shell } from 'electron'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ExportFormat, MergeDocumentsInput, MubuStartParams, PMDoc } from '../shared/types'
import {
  closeDatabase,
  createDiary,
  createDocument,
  createFolder,
  getBootstrap,
  getDatabase,
  getDocument,
  initDatabase,
  mergeDocuments,
  moveFolder,
  purgeDocument,
  purgeFolder,
  renameFolder,
  restoreDocument,
  restoreFolder,
  saveDocument,
  saveDocumentSync,
  searchDocuments,
  setSetting,
  trashDocument,
  trashFolder,
  updateDocumentMeta
} from './db'
import { assetFilePath, getAsset, saveImageBase64, saveImageFile } from './assets'
import {
  backupRootFrom,
  contentToEditableMarkdown,
  createBackupZip,
  defaultExportName,
  ensureDailyBackup,
  getBootstrapWithBackup,
  prepareDocumentExport,
  restoreBackupZip
} from './exporters'
import {
  cancelMubuJob,
  cleanupImportCache,
  detectMubu,
  fetchMubuTree,
  getImportJob,
  getLatestImportJob,
  openMubuDesktop,
  pauseMubuJob,
  recoverInterruptedJobs,
  resumeMubuJob,
  retryFailedItems,
  startMubuImport
} from './importers/mubuImporter'
import { importExportFiles } from './importers/fileImporter'
import { importEdiaryExports } from './importers/ediaryFiles'
import { markdownToEditableContent } from './markdownEdit'
import {
  cancelEdiaryJob,
  fetchEdiaryTree,
  getEdiaryJob,
  getEdiaryLatestJob,
  pauseEdiaryJob,
  resumeEdiaryJob,
  retryEdiaryFailed,
  shutdownEdiarySessions,
  startEdiaryImport
} from './importers/ediaryImporter'
import { detectEdiary } from './importers/ediaryDetect'
import { openMubuWebLogin } from './importers/mubuWebLogin'

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'asset',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true }
  }
])

let mainWindow: BrowserWindow | null = null
const userDataRoot = process.env.GF_USER_DATA || join(app.getPath('appData'), 'GlitterFold')
app.setPath('userData', userDataRoot)
const dataDir = join(userDataRoot, 'data')
const backupDir = backupRootFrom(userDataRoot)
let appVersion = '1.0.0'

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1080,
    minHeight: 680,
    show: false,
    backgroundColor: '#f6f4ef',
    title: '拾光折',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      webSecurity: true
    }
  })
  mainWindow.once('ready-to-show', () => mainWindow?.show())

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(https?:|mailto:)/i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const devUrl = process.env.ELECTRON_RENDERER_URL
    if (devUrl && url.startsWith(devUrl)) return
    if (url.startsWith('file://')) return
    event.preventDefault()
    if (/^(https?:|mailto:)/i.test(url)) void shell.openExternal(url)
  })

  const devUrl = process.env.ELECTRON_RENDERER_URL
  if (devUrl) {
    void mainWindow.loadURL(devUrl)
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

function registerAssetProtocol(): void {
  protocol.handle('asset', async (request) => {
    try {
      const url = new URL(request.url)
      const id = decodeURIComponent(url.pathname.replace(/^\/+/, ''))
      const asset = await getAsset(id)
      if (!asset) return new Response('Not found', { status: 404 })
      const filePath = assetFilePath(asset)
      if (!existsSync(filePath)) return new Response('Not found', { status: 404 })
      const data = readFileSync(filePath)
      return new Response(data, {
        status: 200,
        headers: {
          'content-type': asset.mime,
          'cache-control': 'public, max-age=31536000, immutable'
        }
      })
    } catch {
      return new Response('Not found', { status: 404 })
    }
  })
}

function registerIpc(): void {
  // workspace
  ipcMain.handle('workspace:bootstrap', () => getBootstrapWithBackup(backupDir, appVersion))
  ipcMain.handle('workspace:createFolder', (_e, parentId: string | null, name: string) => createFolder(parentId, name))
  ipcMain.handle('workspace:renameFolder', (_e, id: string, name: string) => renameFolder(id, name))
  ipcMain.handle('workspace:moveFolder', (_e, id: string, parentId: string | null) => moveFolder(id, parentId))
  ipcMain.handle('workspace:trashFolder', (_e, id: string) => trashFolder(id))
  ipcMain.handle('workspace:restoreFolder', (_e, id: string) => restoreFolder(id))
  ipcMain.handle('workspace:purgeFolder', (_e, id: string) => purgeFolder(id))
  ipcMain.handle('workspace:createDocument', (_e, folderId: string | null, title?: string) => createDocument(folderId, title))
  ipcMain.handle('workspace:createDiary', (_e, date: string, title?: string) => createDiary(date, title))
  ipcMain.handle('workspace:getDocument', (_e, id: string) => getDocument(id))
  ipcMain.handle('workspace:saveDocument', (_e, id: string, content: PMDoc, title: string) => saveDocument(id, content, title))
  ipcMain.handle('workspace:updateDocumentMeta', (_e, id: string, patch: any) => updateDocumentMeta(id, patch))
  ipcMain.handle('workspace:trashDocument', (_e, id: string) => trashDocument(id))
  ipcMain.handle('workspace:restoreDocument', (_e, id: string) => restoreDocument(id))
  ipcMain.handle('workspace:purgeDocument', (_e, id: string) => purgeDocument(id))
  ipcMain.handle('workspace:mergeDocuments', (_e, input: MergeDocumentsInput) => mergeDocuments(input))
  ipcMain.handle('workspace:search', (_e, query: string) => searchDocuments(query))
  ipcMain.handle('workspace:contentToMarkdown', (_e, content: PMDoc) => contentToEditableMarkdown(content))
  ipcMain.handle('workspace:markdownToContent', (_e, markdown: string) => markdownToEditableContent(String(markdown ?? '')))

  ipcMain.on('workspace:saveSync', (event, id: string, content: PMDoc, title: string) => {
    try {
      if (typeof id === 'string' && content && typeof content === 'object') {
        saveDocumentSync(id, content, typeof title === 'string' ? title : '未命名文档')
        event.returnValue = true
        return
      }
    } catch {
      // fall through
    }
    event.returnValue = false
  })

  // assets
  ipcMain.handle('assets:pickImages', async () => {
    const win = mainWindow
    const result = await dialog.showOpenDialog(win ?? undefined!, {
      title: '选择图片',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'] }]
    })
    if (result.canceled) return []
    const records = []
    for (const filePath of result.filePaths) {
      records.push(await saveImageFile(filePath))
    }
    return records
  })
  ipcMain.handle('assets:saveBase64', (_e, base64: string, originalName?: string) => saveImageBase64(base64, originalName))

  // exporter
  ipcMain.handle('exporter:exportDocument', async (_e, id: string, format: ExportFormat) => {
    if (!['md', 'opml', 'json'].includes(format)) throw new Error('不支持的导出格式')
    const doc = await getDocument(id, false)
    if (!doc) throw new Error('文档不存在')
    const filters =
      format === 'md'
        ? [{ name: 'Markdown', extensions: ['md'] }]
        : format === 'opml'
          ? [{ name: 'OPML', extensions: ['opml'] }]
          : [{ name: 'JSON', extensions: ['json'] }]
    const result = await dialog.showSaveDialog(mainWindow ?? undefined!, {
      title: '导出文档',
      defaultPath: join(app.getPath('documents'), defaultExportName(doc, format)),
      filters
    })
    if (result.canceled || !result.filePath) return null
    return prepareDocumentExport(doc, format, result.filePath)
  })
  ipcMain.handle('exporter:saveBinary', async (_e, defaultName: string, dataUrlOrBase64: string) => {
    const cleanName = String(defaultName || '导出文件').replace(/[\\/:*?"<>|]/g, '_')
    const ext = cleanName.includes('.') ? cleanName.slice(cleanName.lastIndexOf('.') + 1).toLowerCase() : ''
    const filters =
      ext === 'png'
        ? [{ name: 'PNG 图片', extensions: ['png'] }]
        : ext === 'svg'
          ? [{ name: 'SVG 矢量图', extensions: ['svg'] }]
          : [{ name: '所有文件', extensions: ['*'] }]
    const result = await dialog.showSaveDialog(mainWindow ?? undefined!, {
      title: '导出思维导图',
      defaultPath: join(app.getPath('documents'), cleanName),
      filters
    })
    if (result.canceled || !result.filePath) return null
    const raw = String(dataUrlOrBase64 || '')
    const base64 = raw.includes(',') ? raw.slice(raw.indexOf(',') + 1) : raw
    const buffer = Buffer.from(base64, 'base64')
    const { writeFileSync } = await import('node:fs')
    writeFileSync(result.filePath, buffer)
    return result.filePath
  })
  ipcMain.handle('exporter:backupAll', async () => {
    const date = new Date()
    const stamp = `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}`
    const result = await dialog.showSaveDialog(mainWindow ?? undefined!, {
      title: '导出完整备份',
      defaultPath: join(app.getPath('documents'), `拾光折备份-${stamp}.zip`),
      filters: [{ name: '拾光折备份', extensions: ['zip'] }]
    })
    if (result.canceled || !result.filePath) return null
    await createBackupZip(result.filePath, appVersion)
    await setSetting('lastBackupAt', String(Date.now()))
    return result.filePath
  })
  ipcMain.handle('exporter:restoreBackup', async () => {
    const result = await dialog.showOpenDialog(mainWindow ?? undefined!, {
      title: '从备份恢复',
      properties: ['openFile'],
      filters: [{ name: '拾光折备份', extensions: ['zip'] }]
    })
    if (result.canceled || !result.filePaths[0]) return false
    await restoreBackupZip(result.filePaths[0], backupDir, appVersion)
    return true
  })
  ipcMain.handle('exporter:openDataDir', async () => {
    await shell.openPath(dataDir)
  })
  ipcMain.handle('exporter:cleanupImportCache', () => cleanupImportCache())

  // importer
  ipcMain.handle('importer:mubuDetect', () => detectMubu())
  ipcMain.handle('importer:mubuLogin', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender) ?? mainWindow
    const session = await openMubuWebLogin(win)
    return Boolean(session)
  })
  ipcMain.handle('importer:mubuFetchTree', () => fetchMubuTree())
  ipcMain.handle('importer:mubuStart', (_e, params: MubuStartParams) => startMubuImport(params))
  ipcMain.handle('importer:mubuGetJob', (_e, id: string) => getImportJob(id))
  ipcMain.handle('importer:mubuResumeJob', (_e, id: string) => resumeMubuJob(id))
  ipcMain.handle('importer:mubuRetryFailed', (_e, id: string) => retryFailedItems(id))
  ipcMain.handle('importer:mubuPauseJob', (_e, id: string) => pauseMubuJob(id))
  ipcMain.handle('importer:mubuCancelJob', (_e, id: string) => cancelMubuJob(id))
  ipcMain.handle('importer:mubuLatestJob', () => getLatestImportJob('mubu'))
  ipcMain.handle('importer:importFiles', async () => {
    const result = await dialog.showOpenDialog(mainWindow ?? undefined!, {
      title: '选择幕布导出的文件（OPML / Markdown）',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: '幕布导出文件', extensions: ['opml', 'md', 'markdown'] },
        { name: '所有文件', extensions: ['*'] }
      ]
    })
    if (result.canceled || !result.filePaths.length) return null
    return importExportFiles(result.filePaths)
  })
  ipcMain.handle('importer:importEdiaryFiles', async () => {
    const result = await dialog.showOpenDialog(mainWindow ?? undefined!, {
      title: '选择 eDiary 导出的文件（Markdown / HTML / TXT / RTF）',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'eDiary 导出文件', extensions: ['md', 'markdown', 'html', 'htm', 'txt', 'rtf'] },
        { name: '所有文件', extensions: ['*'] }
      ]
    })
    if (result.canceled || !result.filePaths.length) return null
    return importEdiaryExports({ files: result.filePaths })
  })
  ipcMain.handle('importer:importEdiaryFolder', async () => {
    const result = await dialog.showOpenDialog(mainWindow ?? undefined!, {
      title: '选择 eDiary 导出的文件夹（以树形目录结构导出）',
      properties: ['openDirectory']
    })
    if (result.canceled || !result.filePaths[0]) return null
    return importEdiaryExports({ folder: result.filePaths[0] })
  })
  ipcMain.handle('importer:openMubu', () => openMubuDesktop())
  ipcMain.handle('importer:ediaryDetect', () => detectEdiary())
  ipcMain.handle('importer:ediaryPickExe', async () => {
    const result = await dialog.showOpenDialog(mainWindow ?? undefined!, {
      title: '选择 eDiary 程序（eDiary.exe，需要 4.4.4 及以上版本）',
      properties: ['openFile'],
      filters: [{ name: 'eDiary 程序', extensions: ['exe'] }]
    })
    if (result.canceled || !result.filePaths[0]) return null
    await setSetting('ediaryExePath', result.filePaths[0])
    return result.filePaths[0]
  })
  ipcMain.handle('importer:ediaryPickFile', async () => {
    const result = await dialog.showOpenDialog(mainWindow ?? undefined!, {
      title: '选择 eDiary 日记本（.edf）',
      properties: ['openFile'],
      filters: [{ name: 'eDiary 日记本', extensions: ['edf'] }]
    })
    if (result.canceled || !result.filePaths[0]) return null
    await setSetting('ediaryEdfPath', result.filePaths[0])
    return result.filePaths[0]
  })
  ipcMain.handle('importer:ediaryFetchTree', (_e, params) => fetchEdiaryTree(params))
  ipcMain.handle('importer:ediaryStart', (_e, params) => startEdiaryImport(params))
  ipcMain.handle('importer:ediaryGetJob', (_e, id: string) => getEdiaryJob(id))
  ipcMain.handle('importer:ediaryResumeJob', (_e, id: string, password?: string) => resumeEdiaryJob(id, password))
  ipcMain.handle('importer:ediaryRetryFailed', (_e, id: string, password?: string) => retryEdiaryFailed(id, password))
  ipcMain.handle('importer:ediaryPauseJob', (_e, id: string) => pauseEdiaryJob(id))
  ipcMain.handle('importer:ediaryCancelJob', (_e, id: string) => cancelEdiaryJob(id))
  ipcMain.handle('importer:ediaryLatestJob', () => getEdiaryLatestJob())
}

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })

  app.whenReady().then(async () => {
    app.setAppUserModelId('com.glitterfold.app')
    appVersion = app.getVersion()
    await initDatabase(dataDir)
    getDatabase()
    recoverInterruptedJobs()
    registerAssetProtocol()
    registerIpc()
    Menu.setApplicationMenu(null)
    createWindow()

    setTimeout(() => {
      void ensureDailyBackup(backupDir, appVersion).catch((err) => {
        console.error('自动备份失败：', err instanceof Error ? err.message : String(err))
      })
    }, 1800)

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  app.on('before-quit', () => {
    shutdownEdiarySessions()
    closeDatabase()
  })
}

// 避免未使用告警
void getBootstrap
