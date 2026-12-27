import { useState } from 'react'
import { BookOpen, Download, FileText, RotateCcw, X } from 'lucide-react'
import { MubuImportPanel } from './import/MubuImportPanel'
import { EdiaryImportPanel } from './import/EdiaryImportPanel'
import { isMobilePlatform } from '../platform'
import { errorMessage, useAppStore } from '../store'

export type ImportTab = 'mubu' | 'ediary'

interface ImportModalProps {
  initialTab?: ImportTab
  onClose: () => void
}

function MobileImportPanel({ onClose }: { onClose: () => void }) {
  const [busy, setBusy] = useState<string | null>(null)
  const toast = useAppStore((s) => s.toast)
  const refreshMeta = useAppStore((s) => s.refreshMeta)
  const flushSave = useAppStore((s) => s.flushSave)
  const resetActive = useAppStore((s) => s.resetActive)
  const loadBootstrap = useAppStore((s) => s.loadBootstrap)
  const confirmDialog = useAppStore((s) => s.confirmDialog)

  const importFiles = async () => {
    if (busy) return
    setBusy('files')
    try {
      await flushSave()
      const report = await window.glitterfold.importer.importFiles()
      if (!report) return
      await refreshMeta()
      if (report.job.failed > 0) toast(`已导入 ${report.job.succeeded} 篇，${report.job.failed} 篇失败`, 'info')
      else toast(`已导入 ${report.job.succeeded} 篇文档`, 'success')
      if (report.firstDocId) await useAppStore.getState().openDocument(report.firstDocId)
      onClose()
    } catch (err) {
      toast(`导入失败：${errorMessage(err)}`, 'error')
    } finally {
      setBusy(null)
    }
  }

  const restoreBackup = async () => {
    if (busy) return
    const ok = await confirmDialog({
      title: '从备份恢复数据？',
      message: '备份中的文件夹、文档和图片会替换当前数据。恢复前会自动把当前数据另存一份到应用目录，当前打开文档的更改会先保存。',
      confirmLabel: '选择备份并恢复',
      danger: true
    })
    if (!ok) return
    setBusy('restore')
    try {
      await flushSave()
      const restored = await window.glitterfold.exporter.restoreBackup()
      if (!restored) return
      resetActive()
      await loadBootstrap()
      toast('已从备份恢复', 'success')
      onClose()
    } catch (err) {
      toast(`恢复失败：${errorMessage(err)}`, 'error')
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="mobile-import-panel">
      <p className="mobile-import-hint">
        手机端不支持直连幕布或 eDiary。可在电脑端导入后导出完整备份，再在这里恢复；也可以直接导入 Markdown / OPML 文件。
      </p>
      <button className="btn btn-primary btn-lg mobile-import-btn" disabled={Boolean(busy)} onClick={() => void restoreBackup()}>
        <RotateCcw size={17} />
        {busy === 'restore' ? '正在恢复…' : '从备份恢复'}
      </button>
      <button className="btn btn-soft btn-lg mobile-import-btn" disabled={Boolean(busy)} onClick={() => void importFiles()}>
        <FileText size={17} />
        {busy === 'files' ? '正在导入…' : '导入 Markdown / OPML 文件'}
      </button>
      <p className="mobile-import-tip">
        备份文件为「拾光折备份-日期.zip」，由电脑端「备份与设置 → 立即备份」或手机端「备份到文件」生成。
      </p>
    </div>
  )
}

export function ImportModal({ initialTab = 'mubu', onClose }: ImportModalProps) {
  const [tab, setTab] = useState<ImportTab>(initialTab)
  const mobile = isMobilePlatform()

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="modal-card import-card" role="dialog" aria-modal="true">
        <div className="modal-header import-header">
          <div className="import-header-title">
            <span className="import-header-icon">
              <Download size={17} />
            </span>
            <div>
              <div className="dialog-title">{mobile ? '导入与备份' : '导入笔记'}</div>
              <div className="import-sub">
                {mobile ? '通过备份或 Markdown / OPML 文件迁移，数据只保存在本机' : '支持幕布与 eDiary，数据只保存在本机'}
              </div>
            </div>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="关闭" title="关闭（导入会在后台继续）">
            <X size={18} />
          </button>
        </div>
        {mobile ? (
          <MobileImportPanel onClose={onClose} />
        ) : (
          <>
            <div className="import-tabs">
              <button className={`import-tab ${tab === 'mubu' ? 'is-active' : ''}`} onClick={() => setTab('mubu')}>
                <Download size={14} />
                幕布
              </button>
              <button className={`import-tab ${tab === 'ediary' ? 'is-active' : ''}`} onClick={() => setTab('ediary')}>
                <BookOpen size={14} />
                eDiary
              </button>
            </div>
            {tab === 'mubu' ? <MubuImportPanel onClose={onClose} /> : <EdiaryImportPanel onClose={onClose} />}
          </>
        )}
      </div>
    </div>
  )
}
