import { useEffect, useMemo, useState } from 'react'
import { ChevronDown, ChevronUp, Merge, X } from 'lucide-react'
import type { DocumentMeta } from '@shared/types'
import { defaultMergedNoteTitle } from '../../../core/mergeNotes'
import { errorMessage, useAppStore } from '../store'
import { folderPath, formatTime } from '../lib/tree'

interface MergeNotesModalProps {
  onClose: () => void
  initialSelectedIds?: string[]
}

export function MergeNotesModal({ onClose, initialSelectedIds = [] }: MergeNotesModalProps) {
  const docs = useAppStore((s) => s.docs)
  const folders = useAppStore((s) => s.folders)
  const flushSave = useAppStore((s) => s.flushSave)
  const refreshMeta = useAppStore((s) => s.refreshMeta)
  const openDocument = useAppStore((s) => s.openDocument)
  const toast = useAppStore((s) => s.toast)

  const notes = useMemo(
    () =>
      docs
        .filter((d) => d.deletedAt == null && d.kind !== 'diary')
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [docs]
  )
  const noteMap = useMemo(() => new Map(notes.map((d) => [d.id, d])), [notes])
  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    initialSelectedIds.filter((id, index, arr) => noteMap.has(id) && arr.indexOf(id) === index)
  )
  const [manualTitle, setManualTitle] = useState<string | null>(null)
  const [trashSources, setTrashSources] = useState(false)
  const [busy, setBusy] = useState(false)

  const selectedDocs = useMemo(
    () => selectedIds.map((id) => noteMap.get(id)).filter((doc): doc is DocumentMeta => Boolean(doc)),
    [selectedIds, noteMap]
  )
  const autoTitle = useMemo(() => defaultMergedNoteTitle(selectedDocs.map((doc) => doc.title)), [selectedDocs])
  const titleValue = manualTitle ?? (selectedDocs.length ? autoTitle : '')
  const destinationPath = useMemo(() => {
    if (!selectedDocs.length) return ''
    const path = folderPath(folders, selectedDocs[0].folderId).map((f) => f.name).join(' / ')
    return path || '我的文档'
  }, [selectedDocs, folders])

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [busy, onClose])

  const close = () => {
    if (!busy) onClose()
  }

  const toggle = (id: string) => {
    if (busy) return
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  const move = (id: string, delta: number) => {
    if (busy) return
    setSelectedIds((prev) => {
      const index = prev.indexOf(id)
      const target = index + delta
      if (index < 0 || target < 0 || target >= prev.length) return prev
      const next = [...prev]
      const [item] = next.splice(index, 1)
      next.splice(target, 0, item)
      return next
    })
  }

  const confirm = async () => {
    if (busy || selectedDocs.length < 2) return
    const ids = selectedDocs.map((doc) => doc.id)
    const count = ids.length
    setBusy(true)
    try {
      await flushSave()
      const created = await window.glitterfold.workspace.mergeDocuments({
        documentIds: ids,
        title: titleValue.trim() || undefined,
        trashSources
      })
      await refreshMeta()
      onClose()
      await openDocument(created.id)
      toast(`已将 ${count} 篇笔记合并为新笔记`, 'success')
    } catch (err) {
      setBusy(false)
      toast(`合并失败：${errorMessage(err)}`, 'error')
    }
  }

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div className="modal-card merge-card" role="dialog" aria-modal="true" aria-label="合并笔记">
        <div className="modal-header merge-header">
          <div>
            <div className="dialog-title">合并笔记</div>
            <div className="merge-subtitle">选择两篇或更多笔记，按顺序合并成一份新笔记，原有层级、样式与图片都会完整保留</div>
          </div>
          <button className="icon-btn" onClick={close} aria-label="关闭" disabled={busy}>
            <X size={16} />
          </button>
        </div>

        <div className="merge-body">
          <div className="merge-pane">
            <div className="merge-pane-head">
              <span>选择笔记</span>
              <span className="merge-count">{notes.length} 篇可选</span>
            </div>
            <div className="merge-list">
              {notes.length ? (
                notes.map((doc) => {
                  const order = selectedIds.indexOf(doc.id)
                  const checked = order >= 0
                  const path = folderPath(folders, doc.folderId).map((f) => f.name).join(' / ') || '我的文档'
                  return (
                    <label key={doc.id} className={`merge-option ${checked ? 'is-selected' : ''}`}>
                      <input type="checkbox" checked={checked} disabled={busy} onChange={() => toggle(doc.id)} />
                      <div className="merge-option-main">
                        <div className="merge-option-title">{doc.title || '未命名文档'}</div>
                        <div className="merge-option-meta">
                          {path} · {doc.nodeCount} 个节点 · {formatTime(doc.updatedAt)}
                        </div>
                      </div>
                      {checked ? <span className="merge-order-badge">{order + 1}</span> : null}
                    </label>
                  )
                })
              ) : (
                <div className="merge-empty">还没有可合并的笔记</div>
              )}
            </div>
          </div>

          <div className="merge-pane merge-pane-order">
            <div className="merge-pane-head">
              <span>合并顺序</span>
              <span className="merge-count">{selectedDocs.length ? `${selectedDocs.length} 篇` : '至少 2 篇'}</span>
            </div>
            <div className="merge-list merge-order-list">
              {selectedDocs.length ? (
                selectedDocs.map((doc, index) => (
                  <div key={doc.id} className="merge-order-row">
                    <span className="merge-order-num">{index + 1}</span>
                    <span className="merge-order-title" title={doc.title}>
                      {doc.title || '未命名文档'}
                    </span>
                    <span className="merge-order-actions">
                      <button
                        type="button"
                        className="mini-btn"
                        title="上移"
                        aria-label="上移"
                        disabled={busy || index === 0}
                        onClick={() => move(doc.id, -1)}
                      >
                        <ChevronUp size={14} />
                      </button>
                      <button
                        type="button"
                        className="mini-btn"
                        title="下移"
                        aria-label="下移"
                        disabled={busy || index === selectedDocs.length - 1}
                        onClick={() => move(doc.id, 1)}
                      >
                        <ChevronDown size={14} />
                      </button>
                      <button
                        type="button"
                        className="mini-btn merge-remove-btn"
                        title="移除"
                        aria-label="移除"
                        disabled={busy}
                        onClick={() => toggle(doc.id)}
                      >
                        <X size={13} />
                      </button>
                    </span>
                  </div>
                ))
              ) : (
                <div className="merge-empty">在左侧勾选要合并的笔记，合并顺序会显示在这里</div>
              )}
            </div>
            {selectedDocs.length >= 2 ? (
              <div className="merge-destination">新笔记将保存到：{destinationPath}</div>
            ) : null}
          </div>
        </div>

        <div className="merge-footer">
          <div className="merge-title-row">
            <label htmlFor="merge-title-input">新笔记标题</label>
            <input
              id="merge-title-input"
              className="text-input merge-title-input"
              value={titleValue}
              maxLength={200}
              disabled={busy}
              placeholder={selectedDocs.length ? defaultMergedNoteTitle(selectedDocs.map((doc) => doc.title)) : '合并后的笔记标题'}
              onChange={(e) => setManualTitle(e.target.value)}
            />
          </div>
          <label className="merge-trash-toggle">
            <input
              type="checkbox"
              checked={trashSources}
              disabled={busy}
              onChange={(e) => setTrashSources(e.target.checked)}
            />
            <span>合并后把原笔记移入回收站（可在回收站中恢复）</span>
          </label>
          <div className="dialog-actions merge-actions">
            {selectedDocs.length === 1 ? <span className="merge-hint">再选择至少 1 篇笔记即可合并</span> : null}
            <button className="btn btn-ghost" onClick={close} disabled={busy}>
              取消
            </button>
            <button
              className="btn btn-primary"
              disabled={busy || selectedDocs.length < 2}
              onClick={() => void confirm()}
            >
              <Merge size={15} />
              {busy ? '正在合并…' : selectedDocs.length >= 2 ? `合并 ${selectedDocs.length} 篇为新笔记` : '合并为一份新笔记'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
