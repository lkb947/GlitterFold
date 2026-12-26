import { useCallback, useEffect, useState } from 'react'
import { useAppStore } from './store'
import { Sidebar } from './components/Sidebar'
import { Dashboard } from './components/Dashboard'
import { DiaryView } from './components/DiaryView'
import { TrashPanel } from './components/TrashPanel'
import { DocumentView } from './components/DocumentView'
import { ImportModal, type ImportTab } from './components/ImportModal'
import { SearchOverlay } from './components/SearchOverlay'
import { SettingsModal } from './components/SettingsModal'
import { DialogHost, ToastHost } from './components/Overlays'

export default function App() {
  const loading = useAppStore((s) => s.loading)
  const activeDoc = useAppStore((s) => s.activeDoc)
  const view = useAppStore((s) => s.view)
  const loadBootstrap = useAppStore((s) => s.loadBootstrap)

  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => localStorage.getItem('gf-sidebar-collapsed') === '1')
  const [searchOpen, setSearchOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [importTab, setImportTab] = useState<ImportTab>('mubu')
  const [settingsOpen, setSettingsOpen] = useState(false)

  useEffect(() => {
    void loadBootstrap()
  }, [loadBootstrap])

  useEffect(() => {
    localStorage.setItem('gf-sidebar-collapsed', sidebarCollapsed ? '1' : '0')
  }, [sidebarCollapsed])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setImportOpen(false)
        setSettingsOpen(false)
        setSearchOpen(true)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  useEffect(() => {
    const flushSync = () => {
      const state = useAppStore.getState()
      if (state.dirty && state.activeDoc) {
        window.glitterfold.workspace.saveDocumentSync(state.activeDoc.id, state.activeDoc.content, state.activeDoc.title)
      }
    }
    const onBeforeUnload = () => flushSync()
    const onBlur = () => {
      void useAppStore.getState().flushSave()
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload)
      window.removeEventListener('blur', onBlur)
    }
  }, [])

  const openSearch = useCallback(() => {
    setImportOpen(false)
    setSettingsOpen(false)
    setSearchOpen(true)
  }, [])
  const openImport = useCallback((tab: ImportTab = 'mubu') => {
    setSearchOpen(false)
    setSettingsOpen(false)
    setImportTab(tab)
    setImportOpen(true)
  }, [])
  const openSettings = useCallback(() => {
    setSearchOpen(false)
    setImportOpen(false)
    setSettingsOpen(true)
  }, [])

  if (loading) {
    return (
      <div className="splash">
        <div className="splash-mark">折</div>
        <div className="splash-name">拾光折</div>
        <div className="splash-tip">在折叠的时光里，珍藏每一缕微光</div>
      </div>
    )
  }

  return (
    <div className="app-shell">
      <Sidebar
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((v) => !v)}
        onOpenSearch={openSearch}
        onOpenImport={() => openImport('mubu')}
        onOpenSettings={openSettings}
      />
      <main className="app-main">
        {view === 'trash' ? (
          <TrashPanel />
        ) : activeDoc ? (
          <DocumentView />
        ) : view === 'diary' ? (
          <DiaryView onOpenImport={() => openImport('ediary')} />
        ) : (
          <Dashboard onOpenImport={() => openImport('mubu')} onOpenSearch={openSearch} />
        )}
      </main>

      {searchOpen ? <SearchOverlay onClose={() => setSearchOpen(false)} /> : null}
      {importOpen ? (
        <ImportModal
          initialTab={importTab}
          onClose={() => {
            setImportOpen(false)
            void useAppStore.getState().refreshMeta()
          }}
        />
      ) : null}
      {settingsOpen ? <SettingsModal onClose={() => setSettingsOpen(false)} /> : null}

      <DialogHost />
      <ToastHost />
    </div>
  )
}
