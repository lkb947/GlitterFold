import { create } from 'zustand'
import type { DocumentMeta, DocumentMetaPatch, DocumentRecord, FolderRecord, PMDoc } from '@shared/types'
import { todayKey } from './lib/diary'

export type SaveState = 'idle' | 'dirty' | 'saving' | 'saved' | 'error'

export interface ToastItem {
  id: number
  message: string
  kind: 'info' | 'success' | 'error'
}

export interface PromptOptions {
  title: string
  message?: string
  defaultValue?: string
  placeholder?: string
  confirmLabel?: string
}

export interface ConfirmOptions {
  title: string
  message?: string
  confirmLabel?: string
  danger?: boolean
}

export interface DialogRequest {
  kind: 'prompt' | 'confirm'
  title: string
  message?: string
  defaultValue?: string
  placeholder?: string
  confirmLabel?: string
  danger?: boolean
  resolve: (value: any) => void
}

interface AppState {
  loading: boolean
  folders: FolderRecord[]
  docs: DocumentMeta[]
  dataDir: string
  backupDir: string
  lastBackupAt: number | null
  appVersion: string

  activeDoc: DocumentRecord | null
  selectedDocId: string | null
  view: 'home' | 'diary' | 'trash'
  dirty: boolean
  saveState: SaveState
  pendingFocusNodeId: string | null

  dialog: DialogRequest | null
  toasts: ToastItem[]

  loadBootstrap: () => Promise<void>
  refreshMeta: () => Promise<void>
  openDocument: (id: string, focusNodeId?: string) => Promise<void>
  showDashboard: () => Promise<void>
  showDiary: () => Promise<void>
  showTrash: () => Promise<void>
  createDiary: (date?: string) => Promise<DocumentRecord | null>
  updateActiveMeta: (patch: DocumentMetaPatch) => Promise<void>
  setActiveContent: (content: PMDoc) => void
  setActiveTitle: (title: string) => void
  setActiveFavorite: (favorite: boolean) => Promise<void>
  scheduleSave: () => void
  saveNow: () => Promise<void>
  flushSave: () => Promise<void>
  clearPendingFocus: () => void
  resetActive: () => void

  promptDialog: (opts: PromptOptions) => Promise<string | null>
  confirmDialog: (opts: ConfirmOptions) => Promise<boolean>
  closeDialog: (value: any) => void
  toast: (message: string, kind?: ToastItem['kind']) => void
  dismissToast: (id: number) => void
}

let saveTimer: ReturnType<typeof setTimeout> | null = null
let savingPromise: Promise<void> | null = null
let toastSeq = 1

function clearSaveTimer(): void {
  if (saveTimer) {
    clearTimeout(saveTimer)
    saveTimer = null
  }
}

function errorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err)
  return raw.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '').trim()
}

export const useAppStore = create<AppState>((set, get) => ({
  loading: true,
  folders: [],
  docs: [],
  dataDir: '',
  backupDir: '',
  lastBackupAt: null,
  appVersion: '',
  activeDoc: null,
  selectedDocId: null,
  view: 'home',
  dirty: false,
  saveState: 'idle',
  pendingFocusNodeId: null,
  dialog: null,
  toasts: [],

  loadBootstrap: async () => {
    try {
      const data = await window.glitterfold.workspace.bootstrap()
      set({
        folders: data.folders,
        docs: data.documents,
        dataDir: data.dataDir,
        backupDir: data.backupDir,
        lastBackupAt: data.lastBackupAt,
        appVersion: data.appVersion,
        loading: false
      })
    } catch (err) {
      set({ loading: false })
      get().toast(`加载数据失败：${errorMessage(err)}`, 'error')
    }
  },

  refreshMeta: async () => {
    try {
      const data = await window.glitterfold.workspace.bootstrap()
      set({
        folders: data.folders,
        docs: data.documents,
        dataDir: data.dataDir,
        backupDir: data.backupDir,
        lastBackupAt: data.lastBackupAt,
        appVersion: data.appVersion
      })
    } catch (err) {
      get().toast(`刷新数据失败：${errorMessage(err)}`, 'error')
    }
  },

  openDocument: async (id, focusNodeId) => {
    if (get().activeDoc?.id === id) {
      set({ pendingFocusNodeId: focusNodeId ?? null })
      return
    }
    await get().flushSave()
    try {
      const doc = await window.glitterfold.workspace.getDocument(id)
      if (!doc) {
        get().toast('文档不存在或已被彻底删除', 'error')
        await get().refreshMeta()
        return
      }
      clearSaveTimer()
      const now = Date.now()
      set((state) => ({
        activeDoc: doc,
        selectedDocId: id,
        view: doc.kind === 'diary' ? 'diary' : 'home',
        dirty: false,
        saveState: 'saved',
        pendingFocusNodeId: focusNodeId ?? null,
        docs: state.docs.map((d) => (d.id === id ? { ...d, lastOpenedAt: now } : d))
      }))
    } catch (err) {
      get().toast(`打开文档失败：${errorMessage(err)}`, 'error')
    }
  },

  showDashboard: async () => {
    await get().flushSave()
    clearSaveTimer()
    set({ activeDoc: null, selectedDocId: null, view: 'home', dirty: false, saveState: 'idle', pendingFocusNodeId: null })
  },

  showDiary: async () => {
    await get().flushSave()
    clearSaveTimer()
    set({ activeDoc: null, selectedDocId: null, view: 'diary', dirty: false, saveState: 'idle', pendingFocusNodeId: null })
  },

  showTrash: async () => {
    await get().flushSave()
    clearSaveTimer()
    set({ activeDoc: null, selectedDocId: null, view: 'trash', dirty: false, saveState: 'idle', pendingFocusNodeId: null })
  },

  createDiary: async (date) => {
    await get().flushSave()
    clearSaveTimer()
    try {
      const doc = await window.glitterfold.workspace.createDiary(date ?? todayKey())
      await get().refreshMeta()
      const opened = await window.glitterfold.workspace.getDocument(doc.id)
      if (!opened) return null
      const now = Date.now()
      set((state) => ({
        activeDoc: opened,
        selectedDocId: opened.id,
        view: 'diary',
        dirty: false,
        saveState: 'saved',
        pendingFocusNodeId: null,
        docs: state.docs.map((d) => (d.id === opened.id ? { ...d, lastOpenedAt: now } : d))
      }))
      return opened
    } catch (err) {
      get().toast(`新建日记失败：${errorMessage(err)}`, 'error')
      return null
    }
  },

  updateActiveMeta: async (patch) => {
    const doc = get().activeDoc
    if (!doc) return
    try {
      await window.glitterfold.workspace.updateDocumentMeta(doc.id, patch)
      set((state) => ({
        activeDoc: state.activeDoc ? { ...state.activeDoc, ...patch } : null,
        docs: state.docs.map((d) => (d.id === doc.id ? { ...d, ...patch } : d))
      }))
    } catch (err) {
      get().toast(`更新失败：${errorMessage(err)}`, 'error')
    }
  },

  setActiveContent: (content) => {
    const state = get()
    if (!state.activeDoc) return
    set({
      activeDoc: { ...state.activeDoc, content },
      dirty: true,
      saveState: 'dirty'
    })
    get().scheduleSave()
  },

  setActiveTitle: (title) => {
    const state = get()
    if (!state.activeDoc) return
    set({
      activeDoc: { ...state.activeDoc, title },
      docs: state.docs.map((d) => (d.id === state.activeDoc!.id ? { ...d, title } : d)),
      dirty: true,
      saveState: 'dirty'
    })
    get().scheduleSave()
  },

  setActiveFavorite: async (favorite) => {
    const doc = get().activeDoc
    if (!doc) return
    try {
      await window.glitterfold.workspace.updateDocumentMeta(doc.id, { favorite })
      set((state) => ({
        activeDoc: state.activeDoc ? { ...state.activeDoc, favorite } : null,
        docs: state.docs.map((d) => (d.id === doc.id ? { ...d, favorite } : d))
      }))
    } catch (err) {
      get().toast(`操作失败：${errorMessage(err)}`, 'error')
    }
  },

  scheduleSave: () => {
    clearSaveTimer()
    saveTimer = setTimeout(() => {
      saveTimer = null
      void get().saveNow()
    }, 600)
  },

  saveNow: async () => {
    clearSaveTimer()
    if (savingPromise) {
      await savingPromise
      if (get().dirty && get().activeDoc) await get().saveNow()
      return
    }
    const state = get()
    const doc = state.activeDoc
    if (!doc || !state.dirty) {
      if (state.saveState === 'dirty') set({ saveState: 'saved' })
      return
    }
    const snapshot = { id: doc.id, content: doc.content, title: doc.title }
    set({ dirty: false, saveState: 'saving' })
    savingPromise = (async () => {
      try {
        const result = await window.glitterfold.workspace.saveDocument(snapshot.id, snapshot.content, snapshot.title)
        set((s) => {
          const sameDoc = s.activeDoc && s.activeDoc.id === snapshot.id
          const nextActive = sameDoc
            ? { ...(s.activeDoc as DocumentRecord), updatedAt: result.updatedAt, nodeCount: result.nodeCount, title: snapshot.title }
            : s.activeDoc
          const nextDocs = s.docs.map((d) =>
            d.id === snapshot.id
              ? { ...d, updatedAt: result.updatedAt, nodeCount: result.nodeCount, title: snapshot.title, favorite: d.favorite }
              : d
          )
          return {
            activeDoc: nextActive,
            docs: nextDocs,
            saveState: s.dirty ? 'dirty' : 'saved'
          }
        })
        if (get().dirty && get().activeDoc) get().scheduleSave()
      } catch (err) {
        set({ dirty: true, saveState: 'error' })
        get().toast(`保存失败：${errorMessage(err)}`, 'error')
      } finally {
        savingPromise = null
      }
    })()
    await savingPromise
  },

  flushSave: async () => {
    clearSaveTimer()
    if (savingPromise) await savingPromise
    if (get().dirty && get().activeDoc) await get().saveNow()
  },

  clearPendingFocus: () => set({ pendingFocusNodeId: null }),

  resetActive: () => {
    clearSaveTimer()
    set({ activeDoc: null, selectedDocId: null, dirty: false, saveState: 'idle', pendingFocusNodeId: null })
  },

  promptDialog: (opts) =>
    new Promise<string | null>((resolve) => {
      set({ dialog: { kind: 'prompt', ...opts, resolve } })
    }),

  confirmDialog: (opts) =>
    new Promise<boolean>((resolve) => {
      set({ dialog: { kind: 'confirm', ...opts, resolve } })
    }),

  closeDialog: (value) => {
    const dialog = get().dialog
    if (!dialog) return
    set({ dialog: null })
    dialog.resolve(value)
  },

  toast: (message, kind = 'info') => {
    const id = toastSeq++
    set((state) => ({ toasts: [...state.toasts.slice(-3), { id, message, kind }] }))
    setTimeout(() => {
      get().dismissToast(id)
    }, kind === 'error' ? 6000 : 3200)
  },

  dismissToast: (id) => set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) }))
}))

export { errorMessage }
