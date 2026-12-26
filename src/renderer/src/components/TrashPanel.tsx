import { useMemo, useState } from 'react'
import { FileText, Folder, RotateCcw, Trash2 } from 'lucide-react'
import { errorMessage, useAppStore } from '../store'
import { formatTime, trashRoots } from '../lib/tree'

export function TrashPanel() {
  const folders = useAppStore((s) => s.folders)
  const docs = useAppStore((s) => s.docs)
  const refreshMeta = useAppStore((s) => s.refreshMeta)
  const confirmDialog = useAppStore((s) => s.confirmDialog)
  const toast = useAppStore((s) => s.toast)
  const [busyId, setBusyId] = useState<string | null>(null)

  const roots = useMemo(() => trashRoots(folders, docs), [folders, docs])
  const total = roots.folders.length + roots.docs.length

  const restore = async (kind: 'folder' | 'doc', id: string) => {
    setBusyId(id)
    try {
      if (kind === 'folder') await window.glitterfold.workspace.restoreFolder(id)
      else await window.glitterfold.workspace.restoreDocument(id)
      await refreshMeta()
      toast('已恢复', 'success')
    } catch (err) {
      toast(`恢复失败：${errorMessage(err)}`, 'error')
    } finally {
      setBusyId(null)
    }
  }

  const purge = async (kind: 'folder' | 'doc', id: string, name: string) => {
    const ok = await confirmDialog({
      title: `彻底删除「${name}」？`,
      message:
        kind === 'folder'
          ? '文件夹及其中的所有文档会被永久删除，无法恢复。确认继续吗？'
          : '文档会被永久删除，无法恢复。确认继续吗？',
      confirmLabel: '永久删除',
      danger: true
    })
    if (!ok) return
    setBusyId(id)
    try {
      if (kind === 'folder') await window.glitterfold.workspace.purgeFolder(id)
      else await window.glitterfold.workspace.purgeDocument(id)
      await refreshMeta()
      toast('已永久删除', 'info')
    } catch (err) {
      toast(`删除失败：${errorMessage(err)}`, 'error')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="trash-view">
      <div className="trash-inner">
        <div className="trash-head">
          <div>
            <h1>回收站</h1>
            <p>删除的文档和文件夹会先放在这里，恢复后回到原来的位置。</p>
          </div>
          <span className="trash-count">{total} 项</span>
        </div>

        {total === 0 ? (
          <div className="trash-empty">
            <Trash2 size={34} />
            <div className="trash-empty-title">回收站是空的</div>
            <div>在侧栏删除的文档会出现在这里，可以随时恢复。</div>
          </div>
        ) : (
          <div className="trash-list">
            {roots.folders.map((f) => (
              <div key={f.id} className="trash-row">
                <div className="trash-row-main">
                  <span className="trash-kind trash-kind-folder">
                    <Folder size={16} />
                    文件夹
                  </span>
                  <span className="trash-name">{f.name}</span>
                  <span className="trash-time">{formatTime(f.deletedAt)} 移入</span>
                </div>
                <div className="trash-actions">
                  <button className="btn btn-soft btn-small" disabled={busyId === f.id} onClick={() => void restore('folder', f.id)}>
                    <RotateCcw size={14} />
                    恢复
                  </button>
                  <button className="btn btn-ghost btn-small btn-ghost-danger" disabled={busyId === f.id} onClick={() => void purge('folder', f.id, f.name)}>
                    <Trash2 size={14} />
                    彻底删除
                  </button>
                </div>
              </div>
            ))}
            {roots.docs.map((d) => (
              <div key={d.id} className="trash-row">
                <div className="trash-row-main">
                  <span className="trash-kind">
                    <FileText size={16} />
                    文档
                  </span>
                  <span className="trash-name">{d.title}</span>
                  <span className="trash-time">{formatTime(d.deletedAt)} 移入</span>
                </div>
                <div className="trash-actions">
                  <button className="btn btn-soft btn-small" disabled={busyId === d.id} onClick={() => void restore('doc', d.id)}>
                    <RotateCcw size={14} />
                    恢复
                  </button>
                  <button className="btn btn-ghost btn-small btn-ghost-danger" disabled={busyId === d.id} onClick={() => void purge('doc', d.id, d.title)}>
                    <Trash2 size={14} />
                    彻底删除
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
