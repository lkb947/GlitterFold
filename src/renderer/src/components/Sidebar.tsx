import { useMemo, useState } from 'react'
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  Download,
  FilePlus2,
  FileText,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  PanelLeftClose,
  PanelLeftOpen,
  Merge,
  Pencil,
  PenLine,
  Search,
  Settings2,
  Star,
  Trash2,
  X
} from 'lucide-react'
import type { DocumentMeta, FolderRecord } from '@shared/types'
import { errorMessage, useAppStore } from '../store'
import { isMobilePlatform } from '../platform'
import {
  childFolders,
  countDocsInFolderTree,
  descendantFolderIds,
  docsInFolder,
  folderPath,
  trashRoots,
  visibleDocs,
  visibleFolders
} from '../lib/tree'

interface SidebarProps {
  collapsed: boolean
  onToggleCollapse: () => void
  onOpenSearch: () => void
  onOpenImport: () => void
  onOpenSettings: () => void
  onOpenMerge: () => void
}

type MoveTarget =
  | { kind: 'folder'; id: string; name: string; parentId: string | null }
  | { kind: 'doc'; id: string; name: string; parentId: string | null }

function MoveDialog({ target, onClose }: { target: MoveTarget; onClose: () => void }) {
  const folders = useAppStore((s) => s.folders)
  const refreshMeta = useAppStore((s) => s.refreshMeta)
  const toast = useAppStore((s) => s.toast)
  const [selected, setSelected] = useState<string>(target.parentId ?? '__root__')
  const [busy, setBusy] = useState(false)

  const excluded = useMemo(() => {
    if (target.kind !== 'folder') return new Set<string>()
    return descendantFolderIds(folders, target.id)
  }, [folders, target])

  const options = useMemo(() => {
    const visible = visibleFolders(folders)
    return visible
      .map((f) => ({ folder: f, path: folderPath(visible, f.id).map((p) => p.name).join(' / ') }))
      .sort((a, b) => a.path.localeCompare(b.path, 'zh-CN'))
  }, [folders])

  const confirm = async () => {
    setBusy(true)
    try {
      const dest = selected === '__root__' ? null : selected
      if (target.kind === 'doc') {
        await window.glitterfold.workspace.updateDocumentMeta(target.id, { folderId: dest })
        useAppStore.setState((s) => ({
          activeDoc: s.activeDoc && s.activeDoc.id === target.id ? { ...s.activeDoc, folderId: dest } : s.activeDoc
        }))
      } else {
        await window.glitterfold.workspace.moveFolder(target.id, dest)
      }
      await refreshMeta()
      toast('已移动', 'success')
      onClose()
    } catch (err) {
      toast(`移动失败：${errorMessage(err)}`, 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="modal-card move-card" role="dialog" aria-modal="true">
        <div className="modal-header">
          <div className="dialog-title">移动「{target.name}」到</div>
          <button className="icon-btn" onClick={onClose} aria-label="关闭">
            <X size={16} />
          </button>
        </div>
        <div className="move-list">
          <label className={`move-option ${selected === '__root__' ? 'is-selected' : ''}`}>
            <input type="radio" name="move-target" checked={selected === '__root__'} onChange={() => setSelected('__root__')} />
            <Folder size={15} />
            <span>根目录（我的文档）</span>
          </label>
          {options.map(({ folder, path }) => {
            const disabled = excluded.has(folder.id)
            return (
              <label
                key={folder.id}
                className={`move-option ${selected === folder.id ? 'is-selected' : ''} ${disabled ? 'is-disabled' : ''}`}
                title={disabled ? '不能移动到自身或其子文件夹' : path}
              >
                <input
                  type="radio"
                  name="move-target"
                  disabled={disabled}
                  checked={selected === folder.id}
                  onChange={() => setSelected(folder.id)}
                />
                <Folder size={15} />
                <span className="move-path">{path}</span>
              </label>
            )
          })}
        </div>
        <div className="dialog-actions">
          <button className="btn btn-ghost" onClick={onClose}>
            取消
          </button>
          <button className="btn btn-primary" disabled={busy} onClick={() => void confirm()}>
            移到此处
          </button>
        </div>
      </div>
    </div>
  )
}

export function Sidebar({
  collapsed,
  onToggleCollapse,
  onOpenSearch,
  onOpenImport,
  onOpenSettings,
  onOpenMerge
}: SidebarProps) {
  const folders = useAppStore((s) => s.folders)
  const docs = useAppStore((s) => s.docs)
  const selectedDocId = useAppStore((s) => s.selectedDocId)
  const activeDoc = useAppStore((s) => s.activeDoc)
  const view = useAppStore((s) => s.view)
  const openDocument = useAppStore((s) => s.openDocument)
  const showDiary = useAppStore((s) => s.showDiary)
  const showTrash = useAppStore((s) => s.showTrash)
  const createDiary = useAppStore((s) => s.createDiary)
  const refreshMeta = useAppStore((s) => s.refreshMeta)
  const flushSave = useAppStore((s) => s.flushSave)
  const resetActive = useAppStore((s) => s.resetActive)
  const setActiveTitle = useAppStore((s) => s.setActiveTitle)
  const setActiveFavorite = useAppStore((s) => s.setActiveFavorite)
  const promptDialog = useAppStore((s) => s.promptDialog)
  const confirmDialog = useAppStore((s) => s.confirmDialog)
  const toast = useAppStore((s) => s.toast)

  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(new Set())
  const [moveTarget, setMoveTarget] = useState<MoveTarget | null>(null)

  const favorites = useMemo(
    () =>
      visibleDocs(docs)
        .filter((d) => d.favorite)
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [docs]
  )
  const trashCount = useMemo(() => {
    const roots = trashRoots(folders, docs)
    return roots.folders.length + roots.docs.length
  }, [folders, docs])
  const noteDocs = useMemo(() => docs.filter((d) => d.kind !== 'diary'), [docs])
  const diaryCount = useMemo(() => docs.filter((d) => d.deletedAt == null && d.kind === 'diary').length, [docs])

  const toggleFolder = (id: string) => {
    setCollapsedFolders((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const createDoc = async (folderId: string | null) => {
    try {
      await flushSave()
      const doc = await window.glitterfold.workspace.createDocument(folderId, '未命名文档')
      await refreshMeta()
      await openDocument(doc.id)
    } catch (err) {
      toast(`新建文档失败：${errorMessage(err)}`, 'error')
    }
  }

  const createFolder = async (parentId: string | null) => {
    const name = await promptDialog({
      title: parentId ? '新建子文件夹' : '新建文件夹',
      defaultValue: '新建文件夹',
      placeholder: '文件夹名称',
      confirmLabel: '创建'
    })
    if (!name) return
    try {
      await window.glitterfold.workspace.createFolder(parentId, name)
      if (parentId) {
        setCollapsedFolders((prev) => {
          const next = new Set(prev)
          next.delete(parentId)
          return next
        })
      }
      await refreshMeta()
    } catch (err) {
      toast(`新建文件夹失败：${errorMessage(err)}`, 'error')
    }
  }

  const renameFolder = async (folder: FolderRecord) => {
    const name = await promptDialog({ title: '重命名文件夹', defaultValue: folder.name, confirmLabel: '保存' })
    if (!name || name === folder.name) return
    try {
      await window.glitterfold.workspace.renameFolder(folder.id, name)
      await refreshMeta()
    } catch (err) {
      toast(`重命名失败：${errorMessage(err)}`, 'error')
    }
  }

  const deleteFolder = async (folder: FolderRecord) => {
    const ids = descendantFolderIds(visibleFolders(folders), folder.id)
    const affected = visibleDocs(docs).filter((d) => d.folderId && ids.has(d.folderId)).length
    const ok = await confirmDialog({
      title: `删除文件夹「${folder.name}」？`,
      message: affected
        ? `其中 ${affected} 篇文档会一起移入回收站，之后可以恢复。`
        : '文件夹会移入回收站，之后可以恢复。',
      confirmLabel: '移入回收站',
      danger: true
    })
    if (!ok) return
    try {
      await flushSave()
      await window.glitterfold.workspace.trashFolder(folder.id)
      if (activeDoc?.folderId && ids.has(activeDoc.folderId)) resetActive()
      await refreshMeta()
      toast('已移入回收站', 'info')
    } catch (err) {
      toast(`删除失败：${errorMessage(err)}`, 'error')
    }
  }

  const toggleFavorite = async (doc: DocumentMeta) => {
    if (activeDoc?.id === doc.id) {
      await setActiveFavorite(!doc.favorite)
      return
    }
    try {
      await window.glitterfold.workspace.updateDocumentMeta(doc.id, { favorite: !doc.favorite })
      await refreshMeta()
    } catch (err) {
      toast(`操作失败：${errorMessage(err)}`, 'error')
    }
  }

  const renameDoc = async (doc: DocumentMeta) => {
    await flushSave()
    const title = await promptDialog({ title: '重命名文档', defaultValue: doc.title, confirmLabel: '保存' })
    if (!title || title === doc.title) return
    try {
      if (activeDoc?.id === doc.id) {
        setActiveTitle(title)
        await flushSave()
      } else {
        await window.glitterfold.workspace.updateDocumentMeta(doc.id, { title })
        await refreshMeta()
      }
    } catch (err) {
      toast(`重命名失败：${errorMessage(err)}`, 'error')
    }
  }

  const deleteDoc = async (doc: DocumentMeta) => {
    const ok = await confirmDialog({
      title: `删除文档「${doc.title}」？`,
      message: '文档会移入回收站，之后可以恢复。',
      confirmLabel: '移入回收站',
      danger: true
    })
    if (!ok) return
    try {
      if (activeDoc?.id === doc.id) await flushSave()
      await window.glitterfold.workspace.trashDocument(doc.id)
      if (activeDoc?.id === doc.id) resetActive()
      await refreshMeta()
      toast('已移入回收站', 'info')
    } catch (err) {
      toast(`删除失败：${errorMessage(err)}`, 'error')
    }
  }

  const requestMoveDoc = (doc: DocumentMeta) => {
    setMoveTarget({ kind: 'doc', id: doc.id, name: doc.title, parentId: doc.folderId })
  }

  const renderDocRow = (doc: DocumentMeta, depth: number) => {
    const active = view !== 'trash' && selectedDocId === doc.id
    return (
      <div
        key={doc.id}
        className={`tree-row doc-row ${active ? 'is-active' : ''}`}
        style={{ paddingLeft: 10 + depth * 14 }}
        onClick={() => void openDocument(doc.id)}
        title={doc.title}
      >
        <FileText size={15} className="tree-icon doc-icon" />
        <span className="tree-label">{doc.title || '未命名文档'}</span>
        {doc.favorite ? <Star size={12} className="row-star" fill="currentColor" /> : null}
        <span className="row-actions" onClick={(e) => e.stopPropagation()}>
          <button className="row-action" title={doc.favorite ? '取消收藏' : '收藏'} onClick={() => void toggleFavorite(doc)}>
            <Star size={13} fill={doc.favorite ? 'currentColor' : 'none'} />
          </button>
          <button className="row-action" title="重命名" onClick={() => void renameDoc(doc)}>
            <Pencil size={13} />
          </button>
          <button className="row-action" title="移动到…" onClick={() => requestMoveDoc(doc)}>
            <FolderInput size={13} />
          </button>
          <button className="row-action row-action-danger" title="删除" onClick={() => void deleteDoc(doc)}>
            <Trash2 size={13} />
          </button>
        </span>
      </div>
    )
  }

  const renderFolder = (folder: FolderRecord, depth: number): React.ReactNode => {
    const children = childFolders(folders, folder.id)
    const folderDocs = docsInFolder(noteDocs, folder.id)
    const isCollapsed = collapsedFolders.has(folder.id)
    const total = countDocsInFolderTree(folders, noteDocs, folder.id)
    return (
      <div key={folder.id}>
        <div
          className="tree-row folder-row"
          style={{ paddingLeft: 6 + depth * 14 }}
          onClick={() => toggleFolder(folder.id)}
          title={`${folder.name}（${total} 篇）`}
        >
          <span className="tree-caret">{isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}</span>
          {isCollapsed ? <Folder size={15} className="tree-icon folder-icon" /> : <FolderOpen size={15} className="tree-icon folder-icon" />}
          <span className="tree-label">{folder.name}</span>
          <span className="row-actions" onClick={(e) => e.stopPropagation()}>
            <button className="row-action" title="在此新建文档" onClick={() => void createDoc(folder.id)}>
              <FilePlus2 size={13} />
            </button>
            <button className="row-action" title="新建子文件夹" onClick={() => void createFolder(folder.id)}>
              <FolderPlus size={13} />
            </button>
            <button className="row-action" title="重命名" onClick={() => void renameFolder(folder)}>
              <Pencil size={13} />
            </button>
            <button
              className="row-action"
              title="移动到…"
              onClick={() => setMoveTarget({ kind: 'folder', id: folder.id, name: folder.name, parentId: folder.parentId })}
            >
              <FolderInput size={13} />
            </button>
            <button className="row-action row-action-danger" title="删除" onClick={() => void deleteFolder(folder)}>
              <Trash2 size={13} />
            </button>
          </span>
        </div>
        {!isCollapsed ? (
          <div>
            {children.map((child) => renderFolder(child, depth + 1))}
            {folderDocs.map((doc) => renderDocRow(doc, depth + 1))}
            {!children.length && !folderDocs.length ? (
              <div className="tree-empty" style={{ paddingLeft: 26 + depth * 14 }}>
                空文件夹
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    )
  }

  if (collapsed) {
    return (
      <aside className="sidebar is-collapsed">
        <div className="brand-mark" title="拾光折">
          折
        </div>
        <button className="side-icon-btn" title="展开侧栏" onClick={onToggleCollapse}>
          <PanelLeftOpen size={18} />
        </button>
        <button className="side-icon-btn" title="搜索（Ctrl+K）" onClick={onOpenSearch}>
          <Search size={18} />
        </button>
        <button className="side-icon-btn" title="新建文档" onClick={() => void createDoc(activeDoc?.folderId ?? null)}>
          <FilePlus2 size={18} />
        </button>
        <button className="side-icon-btn" title="合并笔记" onClick={onOpenMerge}>
          <Merge size={18} />
        </button>
        <button className="side-icon-btn" title="日记" onClick={() => void showDiary()}>
          <BookOpen size={18} />
        </button>
        <button className="side-icon-btn side-icon-accent" title={isMobilePlatform() ? '导入与恢复备份' : '导入幕布 / eDiary'} onClick={onOpenImport}>
          <Download size={18} />
        </button>
        <div className="side-spacer" />
        <button className="side-icon-btn" title="回收站" onClick={() => void showTrash()}>
          <Trash2 size={18} />
        </button>
        <button className="side-icon-btn" title="备份与设置" onClick={onOpenSettings}>
          <Settings2 size={18} />
        </button>
      </aside>
    )
  }

  const roots = childFolders(folders, null)
  const rootDocs = docsInFolder(noteDocs, null)
  const totalDocs = noteDocs.filter((d) => d.deletedAt == null).length

  return (
    <aside className="sidebar">
      <div className="sidebar-head">
        <button className="brand" onClick={() => void useAppStore.getState().showDashboard()} title="回到首页">
          <span className="brand-mark">折</span>
          <span className="brand-name">拾光折</span>
        </button>
        <button className="icon-btn" title="收起侧栏" onClick={onToggleCollapse}>
          <PanelLeftClose size={17} />
        </button>
      </div>

      <div className="sidebar-actions">
        <button className="action-row action-search" onClick={onOpenSearch}>
          <Search size={15} />
          <span>搜索文档与日记</span>
          <kbd>Ctrl K</kbd>
        </button>
        <button className="action-row action-primary" onClick={() => void createDoc(activeDoc?.folderId ?? null)}>
          <FilePlus2 size={16} />
          <span>新建文档</span>
        </button>
        <button className="action-row action-diary" onClick={() => void createDiary()}>
          <BookOpen size={16} />
          <span>写今天的日记</span>
        </button>
        <button className="action-row action-import" onClick={onOpenImport}>
          <Download size={16} />
          <span>{isMobilePlatform() ? '导入文件 / 恢复备份' : '导入幕布 / eDiary'}</span>
        </button>
      </div>

      <div className="sidebar-section sidebar-diary-section">
        <div className="section-body">
          <button
            className={`tree-row doc-row diary-nav-row ${view === 'diary' || activeDoc?.kind === 'diary' ? 'is-active' : ''}`}
            onClick={() => void showDiary()}
            title="日记时光轴"
          >
            <BookOpen size={15} className="tree-icon diary-icon" />
            <span className="tree-label">日记</span>
            <span className="section-count">{diaryCount}</span>
          </button>
        </div>
      </div>

      {favorites.length ? (
        <div className="sidebar-section">
          <div className="section-head">
            <span>收藏</span>
            <span className="section-count">{favorites.length}</span>
          </div>
          <div className="section-body">
            {favorites.slice(0, 8).map((doc) => (
              <div
                key={doc.id}
                className={`tree-row doc-row fav-row ${selectedDocId === doc.id && view !== 'trash' ? 'is-active' : ''}`}
                style={{ paddingLeft: 10 }}
                onClick={() => void openDocument(doc.id)}
                title={doc.title}
              >
                <Star size={14} className="tree-icon fav-icon" fill="currentColor" />
                <span className="tree-label">{doc.title}</span>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      <div className="sidebar-section sidebar-tree-section">
        <div className="section-head">
          <span>我的文档</span>
          <span className="section-tools">
            <button className="mini-btn" title="合并笔记" aria-label="合并笔记" onClick={onOpenMerge}>
              <Merge size={14} />
            </button>
            <button className="mini-btn" title="新建文件夹" onClick={() => void createFolder(null)}>
              <FolderPlus size={14} />
            </button>
          </span>
        </div>
        <div className="section-body tree-body">
          {roots.map((f) => renderFolder(f, 0))}
          {rootDocs.map((d) => renderDocRow(d, 0))}
          {!roots.length && !rootDocs.length ? (
            <div className="tree-empty tree-empty-root">
              还没有文档
              <br />
              点上方「新建文档」或「导入」开始
            </div>
          ) : null}
        </div>
      </div>

      <div className="sidebar-foot">
        <button className={`foot-row ${view === 'trash' ? 'is-active' : ''}`} onClick={() => void showTrash()}>
          <Trash2 size={15} />
          <span>回收站</span>
          {trashCount > 0 ? <span className="foot-badge">{trashCount}</span> : null}
        </button>
        <button className="foot-row" onClick={onOpenSettings}>
          <Settings2 size={15} />
          <span>备份与设置</span>
        </button>
        <div className="foot-meta">{totalDocs} 篇文档 · {diaryCount} 篇日记 · 数据保存在本机</div>
      </div>

      {moveTarget ? <MoveDialog target={moveTarget} onClose={() => setMoveTarget(null)} /> : null}
    </aside>
  )
}
