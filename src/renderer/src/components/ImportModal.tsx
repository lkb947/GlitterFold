import { useState } from 'react'
import { BookOpen, Download, X } from 'lucide-react'
import { MubuImportPanel } from './import/MubuImportPanel'
import { EdiaryImportPanel } from './import/EdiaryImportPanel'

export type ImportTab = 'mubu' | 'ediary'

interface ImportModalProps {
  initialTab?: ImportTab
  onClose: () => void
}

export function ImportModal({ initialTab = 'mubu', onClose }: ImportModalProps) {
  const [tab, setTab] = useState<ImportTab>(initialTab)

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
              <div className="dialog-title">导入笔记</div>
              <div className="import-sub">支持幕布与 eDiary，数据只保存在本机</div>
            </div>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="关闭" title="关闭（导入会在后台继续）">
            <X size={18} />
          </button>
        </div>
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
      </div>
    </div>
  )
}
