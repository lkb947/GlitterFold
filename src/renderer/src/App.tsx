import { useCallback, useEffect, useState } from 'react'
import { Menu, Search } from 'lucide-react'
import { useAppStore } from './store'
import { Sidebar } from './components/Sidebar'
import { Dashboard } from './components/Dashboard'
import { DiaryView } from './components/DiaryView'
import { TrashPanel } from './components/TrashPanel'
import { DocumentView } from './components/DocumentView'
import { ImportModal, type ImportTab } from './components/ImportModal'
import { SearchOverlay } from './components/SearchOverlay'
import { SettingsModal } from './components/SettingsModal'
import { MergeNotesModal } from './components/MergeNotesModal'
import { DialogHost, ToastHost } from './components/Overlays'
import { isMobilePlatform } from './platform'

export default function App() {
  const mobile = isMobilePlatform()
  const loading = useAppStore((s) => s.loading)
  const activeDoc = useAppStore((s) => s.activeDoc)
  const view = useAppStore((s) => s.view)
  const loadBootstrap = useAppStore((s) => s.loadBootstrap)

  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => localStorage.getItem('gf-sidebar-collapsed') === '1')
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [importTab, setImportTab] = useState<ImportTab>('mubu')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [mergeOpen, setMergeOpen] = useState(false)

  useEffect(() => {
    void loadBootstrap()
  }, [loadBootstrap])

  useEffect(() => {
    localStorage.setItem('gf-sidebar-collapsed', sidebarCollapsed ? '1' : '0')
  }, [sidebarCollapsed])

  useEffect(() => {
    if (!mobile) return
    setDrawerOpen(false)
  }, [mobile, activeDoc?.id, view])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setImportOpen(false)
        setSettingsOpen(false)
        setSearchOpen(true)
      }
      if (e.key === 'Escape') {
        setDrawerOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  useEffect(() => {
    const flushSync = () => {
      const state = useAppStore.getState()
      if (state.dirty && state.activeDoc) {
        if (isMobilePlatform()) {
          void state.flushSave()
        } else {
          window.glitterfold.workspace.saveDocumentSync(state.activeDoc.id, state.activeDoc.content, state.activeDoc.title)
        }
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
    setDrawerOpen(false)
    setImportOpen(false)
    setSettingsOpen(false)
    setMergeOpen(false)
    setSearchOpen(true)
  }, [])
  const openImport = useCallback((tab: ImportTab = 'mubu') => {
    setDrawerOpen(false)
    setSearchOpen(false)
    setSettingsOpen(false)
    setMergeOpen(false)
    setImportTab(tab)
    setImportOpen(true)
  }, [])
  const openSettings = useCallback(() => {
    setDrawerOpen(false)
    setSearchOpen(false)
    setImportOpen(false)
    setMergeOpen(false)
    setSettingsOpen(true)
  }, [])
  const openMerge = useCallback(() => {
    setDrawerOpen(false)
    setSearchOpen(false)
    setImportOpen(false)
    setSettingsOpen(false)
    setMergeOpen(true)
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

  const topbarTitle = activeDoc ? activeDoc.title || '未命名文档' : view === 'diary' ? '日记' : view === 'trash' ? '回收站' : '拾光折'

  return (
    <div className={`app-shell ${mobile ? 'is-mobile' : ''}`}>
      {mobile ? (
        <header className="mobile-topbar">
          <button className="icon-btn" aria-label="打开菜单" onClick={() => setDrawerOpen(true)}>
            <Menu size={20} />
          </button>
          <div className="mobile-topbar-title">{topbarTitle}</div>
          <button className="icon-btn" aria-label="搜索" onClick={openSearch}>
            <Search size={19} />
          </button>
        </header>
      ) : (
        <Sidebar
          collapsed={sidebarCollapsed}
          onToggleCollapse={() => setSidebarCollapsed((v) => !v)}
          onOpenSearch={openSearch}
          onOpenImport={() => openImport('mubu')}
          onOpenSettings={openSettings}
          onOpenMerge={openMerge}
        />
      )}

      {mobile ? (
        <>
          {drawerOpen ? <div className="mobile-drawer-backdrop" onClick={() => setDrawerOpen(false)} /> : null}
          <div className={`mobile-drawer ${drawerOpen ? 'is-open' : ''}`} aria-hidden={!drawerOpen}>
            <Sidebar
              collapsed={false}
              onToggleCollapse={() => setDrawerOpen(false)}
              onOpenSearch={openSearch}
              onOpenImport={() => openImport('mubu')}
              onOpenSettings={openSettings}
              onOpenMerge={openMerge}
            />
          </div>
        </>
      ) : null}

      <main className="app-main">
        {view === 'trash' ? (
          <TrashPanel />
        ) : activeDoc ? (
          <DocumentView />
        ) : view === 'diary' ? (
          <DiaryView onOpenImport={() => openImport('ediary')} />
        ) : (
          <Dashboard onOpenImport={() => openImport('mubu')} onOpenSearch={openSearch} onOpenMerge={openMerge} />
        )}
      </main>

      {searchOpen ? <SearchOverlay onClose={() => setSearchOpen(false)} /> : null}
      {mergeOpen ? <MergeNotesModal onClose={() => setMergeOpen(false)} /> : null}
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
