import { useEffect, useRef, useState } from 'react'
import {
  BookOpen,
  CalendarDays,
  ChevronDown,
  Download,
  FileCode2,
  FileJson,
  FileText,
  FolderOpen,
  ListTree,
  MoreHorizontal,
  Star,
  StickyNote,
  Tag,
  Trash2,
  Waypoints,
  X
} from 'lucide-react'
import type { ExportFormat } from '@shared/types'
import { errorMessage, useAppStore } from '../store'
import { folderPath, formatTime } from '../lib/tree'
import { effectiveDiaryDate, formatDiaryDate } from '../lib/diary'
import { OutlineEditor, type ActiveNodeInfo, type OutlineEditorHandle } from '../editor/OutlineEditor'
import { MindMapView } from './MindMapView'
import { MarkdownView, type MarkdownViewHandle } from './MarkdownView'
import { TagEditor } from './TagEditor'

export function DocumentView() {
  const doc = useAppStore((s) => s.activeDoc)
  const folders = useAppStore((s) => s.folders)
  const saveState = useAppStore((s) => s.saveState)
  const pendingFocusNodeId = useAppStore((s) => s.pendingFocusNodeId)
  const setActiveContent = useAppStore((s) => s.setActiveContent)
  const setActiveTitle = useAppStore((s) => s.setActiveTitle)
  const setActiveFavorite = useAppStore((s) => s.setActiveFavorite)
  const updateActiveMeta = useAppStore((s) => s.updateActiveMeta)
  const clearPendingFocus = useAppStore((s) => s.clearPendingFocus)
  const saveNow = useAppStore((s) => s.saveNow)
  const flushSave = useAppStore((s) => s.flushSave)
  const resetActive = useAppStore((s) => s.resetActive)
  const refreshMeta = useAppStore((s) => s.refreshMeta)
  const confirmDialog = useAppStore((s) => s.confirmDialog)
  const toast = useAppStore((s) => s.toast)

  const [viewMode, setViewMode] = useState<'outline' | 'map' | 'markdown'>('outline')
  const [activeNode, setActiveNode] = useState<ActiveNodeInfo | null>(null)
  const [noteOpen, setNoteOpen] = useState(false)
  const [noteFocusTick, setNoteFocusTick] = useState(0)
  const [moreOpen, setMoreOpen] = useState(false)
  const [exporting, setExporting] = useState(false)
  const editorRef = useRef<OutlineEditorHandle | null>(null)
  const markdownRef = useRef<MarkdownViewHandle | null>(null)
  const moreRef = useRef<HTMLDivElement>(null)
  const noteTextareaRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    setViewMode('outline')
    setActiveNode(null)
    setNoteOpen(false)
    setMoreOpen(false)
  }, [doc?.id])

  useEffect(() => {
    if (!pendingFocusNodeId) return
    if (viewMode === 'markdown') {
      void (async () => {
        await markdownRef.current?.flush()
        setViewMode('outline')
      })()
    } else {
      setViewMode('outline')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingFocusNodeId])

  useEffect(() => {
    if (!moreOpen) return
    const handler = (e: MouseEvent) => {
      if (moreRef.current && !(e.target instanceof Node && moreRef.current.contains(e.target))) setMoreOpen(false)
    }
    window.addEventListener('mousedown', handler)
    return () => window.removeEventListener('mousedown', handler)
  }, [moreOpen])

  useEffect(() => {
    if (noteOpen && viewMode === 'outline') {
      const timer = setTimeout(() => noteTextareaRef.current?.focus(), 30)
      return () => clearTimeout(timer)
    }
    return undefined
  }, [noteOpen, noteFocusTick, viewMode])

  if (!doc) return null

  const isDiary = doc.kind === 'diary'
  const saveLabel =
    saveState === 'saving'
      ? '保存中…'
      : saveState === 'dirty'
        ? '编辑中…'
        : saveState === 'error'
          ? '保存失败，点击重试'
          : '已保存'
  const breadcrumb = folderPath(folders, doc.folderId)
  const diaryDateValue = isDiary ? doc.diaryDate ?? effectiveDiaryDate(doc) : ''

  const doExport = async (format: ExportFormat) => {
    setMoreOpen(false)
    if (exporting) return
    setExporting(true)
    try {
      await flushSave()
      const saved = await window.glitterfold.exporter.exportDocument(doc.id, format)
      if (saved) toast(`已导出：${saved}`, 'success')
    } catch (err) {
      toast(`导出失败：${errorMessage(err)}`, 'error')
    } finally {
      setExporting(false)
    }
  }

  const doDelete = async () => {
    setMoreOpen(false)
    const ok = await confirmDialog({
      title: `删除${isDiary ? '日记' : '文档'}「${doc.title}」？`,
      message: `${isDiary ? '日记' : '文档'}会移入回收站，之后可以恢复。`,
      confirmLabel: '移入回收站',
      danger: true
    })
    if (!ok) return
    try {
      await flushSave()
      await window.glitterfold.workspace.trashDocument(doc.id)
      resetActive()
      await refreshMeta()
      toast('已移入回收站', 'info')
    } catch (err) {
      toast(`删除失败：${errorMessage(err)}`, 'error')
    }
  }

  const jumpToOutline = (nodeId: string) => {
    useAppStore.setState({ pendingFocusNodeId: nodeId })
    setViewMode('outline')
  }

  const changeNote = (value: string) => {
    if (!activeNode) return
    const updated = { ...activeNode, note: value }
    setActiveNode(updated)
    editorRef.current?.updateNote(activeNode.id, value)
  }

  const closeNote = () => {
    setNoteOpen(false)
  }

  const switchMode = async (mode: 'outline' | 'map' | 'markdown') => {
    if (mode === viewMode) return
    if (viewMode === 'markdown' && markdownRef.current) {
      await markdownRef.current.flush()
    }
    setViewMode(mode)
  }

  return (
    <div className="doc-view">
      <header className="doc-header">
        <div className="doc-header-main">
          <div
            className="doc-breadcrumb"
            title={isDiary ? '日记' : breadcrumb.map((f) => f.name).join(' / ') || '根目录'}
          >
            {isDiary ? <BookOpen size={13} /> : <FolderOpen size={13} />}
            <span>{isDiary ? `日记 · ${formatDiaryDate(diaryDateValue)}` : breadcrumb.length ? breadcrumb.map((f) => f.name).join(' / ') : '我的文档'}</span>
            {doc.source === 'mubu' ? <span className="source-chip">来自幕布</span> : null}
            {doc.source === 'ediary' ? <span className="source-chip">来自 eDiary</span> : null}
            {doc.source === 'file' ? <span className="source-chip">文件导入</span> : null}
          </div>
          <input
            className="doc-title-input"
            value={doc.title}
            placeholder={isDiary ? '未命名日记' : '未命名文档'}
            maxLength={200}
            onChange={(e) => setActiveTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                ;(e.target as HTMLInputElement).blur()
              }
            }}
            onBlur={() => void saveNow()}
          />
          {isDiary ? (
            <div className="diary-fields">
              <label className="diary-date-field" title="修改日记日期">
                <CalendarDays size={14} />
                <span>日期</span>
                <input
                  type="date"
                  value={diaryDateValue}
                  onChange={(e) => {
                    if (e.target.value) void updateActiveMeta({ diaryDate: e.target.value })
                  }}
                />
              </label>
              {doc.diaryGroup ? (
                <span className="diary-group-chip" title="来自 eDiary 的日记分组">
                  <BookOpen size={12} />
                  {doc.diaryGroup}
                </span>
              ) : null}
            </div>
          ) : null}
          <div className="doc-tags-row">
            <Tag size={13} className="doc-tags-icon" />
            <TagEditor
              tags={doc.tags}
              compact
              placeholder="添加标签…"
              onChange={(tags) => void updateActiveMeta({ tags })}
            />
          </div>
          <div className="doc-meta">
            <button
              className={`save-status save-${saveState}`}
              onClick={() => {
                if (saveState === 'error') void saveNow()
              }}
              title={saveState === 'error' ? '点击重试保存' : '内容会自动保存在本机'}
            >
              <span className="save-dot" />
              {saveLabel}
            </button>
            <span className="meta-dot">·</span>
            <span>{doc.nodeCount} 个节点</span>
            <span className="meta-dot">·</span>
            <span>更新于 {formatTime(doc.updatedAt)}</span>
          </div>
        </div>
        <div className="doc-header-actions">
          <div className="segmented view-switch">
            <button className={viewMode === 'outline' ? 'is-active' : ''} onClick={() => void switchMode('outline')}>
              <ListTree size={15} />
              大纲
            </button>
            <button className={viewMode === 'map' ? 'is-active' : ''} onClick={() => void switchMode('map')}>
              <Waypoints size={15} />
              思维导图
            </button>
            <button className={viewMode === 'markdown' ? 'is-active' : ''} onClick={() => void switchMode('markdown')}>
              <FileCode2 size={15} />
              Markdown
            </button>
          </div>
          <button
            className={`icon-btn header-star ${doc.favorite ? 'is-on' : ''}`}
            title={doc.favorite ? '取消收藏' : '收藏'}
            onClick={() => void setActiveFavorite(!doc.favorite)}
          >
            <Star size={18} fill={doc.favorite ? 'currentColor' : 'none'} />
          </button>
          {viewMode === 'outline' ? (
            <button
              className={`icon-btn header-note-btn ${noteOpen ? 'is-on' : ''}`}
              title="节点备注面板"
              onClick={() => setNoteOpen((v) => !v)}
            >
              <StickyNote size={18} />
            </button>
          ) : null}
          <div className="menu-wrap" ref={moreRef}>
            <button className="icon-btn" title="更多操作" onClick={() => setMoreOpen((v) => !v)}>
              <MoreHorizontal size={19} />
            </button>
            {moreOpen ? (
              <div className="pop-menu">
                <button className="pop-item" disabled={exporting} onClick={() => void doExport('md')}>
                  <FileText size={15} />
                  导出 Markdown
                </button>
                <button className="pop-item" disabled={exporting} onClick={() => void doExport('opml')}>
                  <Download size={15} />
                  导出 OPML
                </button>
                <button className="pop-item" disabled={exporting} onClick={() => void doExport('json')}>
                  <FileJson size={15} />
                  导出 JSON
                </button>
                <div className="pop-sep" />
                <button className="pop-item pop-danger" onClick={() => void doDelete()}>
                  <Trash2 size={15} />
                  删除{isDiary ? '日记' : '文档'}
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </header>

      <div className={`doc-body ${noteOpen && viewMode === 'outline' ? 'with-note' : ''}`}>
        <div className="doc-main">
          {viewMode === 'markdown' ? (
            <MarkdownView ref={markdownRef} docId={doc.id} content={doc.content} onApply={setActiveContent} />
          ) : viewMode === 'outline' ? (
            <OutlineEditor
              key={doc.id}
              initialContent={doc.content}
              pendingFocusNodeId={pendingFocusNodeId}
              onFocusHandled={clearPendingFocus}
              onChange={setActiveContent}
              onActiveNodeChange={setActiveNode}
              onRequestNote={() => {
                if (noteOpen) setNoteFocusTick((t) => t + 1)
                else setNoteOpen(true)
              }}
              handleRef={editorRef}
            />
          ) : (
            <MindMapView content={doc.content} title={doc.title} onJumpToOutline={jumpToOutline} />
          )}
        </div>

        {noteOpen && viewMode === 'outline' ? (
          <aside className="note-panel">
            <div className="note-head">
              <div className="note-title">
                <StickyNote size={15} />
                节点备注
              </div>
              <button className="icon-btn" onClick={closeNote} title="关闭备注面板">
                <X size={16} />
              </button>
            </div>
            {activeNode ? (
              <>
                <div className="note-target" title={activeNode.note || ''}>
                  当前节点：{activeNode.kind === 'code' ? '代码块' : activeNode.kind === 'quote' ? '引用' : activeNode.kind === 'image' ? '图片' : activeNode.kind === 'table' ? '表格' : '大纲节点'}
                  {activeNode.checked === false ? ' · 待办未完成' : activeNode.checked === true ? ' · 待办已完成' : ''}
                </div>
                <textarea
                  ref={noteTextareaRef}
                  className="note-textarea"
                  value={activeNode.note}
                  placeholder="写下这个节点的补充说明、链接或细节…"
                  onChange={(e) => changeNote(e.target.value)}
                />
                <div className="note-foot">
                  <span>备注随文档自动保存，并会进入全文搜索。</span>
                  <span className="note-count">{activeNode.note.length} 字</span>
                </div>
              </>
            ) : (
              <div className="note-empty">
                <StickyNote size={28} />
                <p>把光标放到任意节点上，或点击节点旁的备注角标，即可在这里编辑该节点的备注。</p>
              </div>
            )}
          </aside>
        ) : null}
      </div>
    </div>
  )
}
