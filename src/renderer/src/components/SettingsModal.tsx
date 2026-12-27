import { useState } from 'react'
import { Archive, Database, FolderOpen, RotateCcw, ShieldCheck, Sparkles, Trash2, X } from 'lucide-react'
import { errorMessage, useAppStore } from '../store'
import { formatTime } from '../lib/tree'
import { isMobilePlatform } from '../platform'

interface SettingsModalProps {
  onClose: () => void
}

export function SettingsModal({ onClose }: SettingsModalProps) {
  const dataDir = useAppStore((s) => s.dataDir)
  const backupDir = useAppStore((s) => s.backupDir)
  const lastBackupAt = useAppStore((s) => s.lastBackupAt)
  const appVersion = useAppStore((s) => s.appVersion)
  const docs = useAppStore((s) => s.docs)
  const toast = useAppStore((s) => s.toast)
  const refreshMeta = useAppStore((s) => s.refreshMeta)
  const flushSave = useAppStore((s) => s.flushSave)
  const resetActive = useAppStore((s) => s.resetActive)
  const loadBootstrap = useAppStore((s) => s.loadBootstrap)
  const confirmDialog = useAppStore((s) => s.confirmDialog)
  const mobile = isMobilePlatform()
  const [busy, setBusy] = useState<string | null>(null)

  const aliveCount = docs.filter((d) => d.deletedAt == null).length
  const diaryCount = docs.filter((d) => d.deletedAt == null && d.kind === 'diary').length

  const backup = async () => {
    if (busy) return
    setBusy('backup')
    try {
      await flushSave()
      const path = await window.glitterfold.exporter.backupAll()
      if (path) {
        toast(mobile ? `备份已生成：${path}（可在分享面板保存到文件或发送）` : `备份已保存：${path}`, 'success')
        await refreshMeta()
      }
    } catch (err) {
      toast(`备份失败：${errorMessage(err)}`, 'error')
    } finally {
      setBusy(null)
    }
  }

  const restore = async () => {
    if (busy) return
    const ok = await confirmDialog({
      title: '从备份恢复数据？',
      message: '备份中的文件夹、文档和图片会替换当前数据。恢复前会自动把当前数据另存一份到备份目录，但当前打开文档的未保存更改会先被保存。',
      confirmLabel: '选择备份并恢复',
      danger: true
    })
    if (!ok) return
    setBusy('restore')
    try {
      await flushSave()
      const restored = await window.glitterfold.exporter.restoreBackup()
      if (restored) {
        resetActive()
        await loadBootstrap()
        toast('已从备份恢复', 'success')
      }
    } catch (err) {
      toast(`恢复失败：${errorMessage(err)}`, 'error')
    } finally {
      setBusy(null)
    }
  }

  const openDataDir = async () => {
    try {
      await window.glitterfold.exporter.openDataDir()
    } catch (err) {
      toast(`打开目录失败：${errorMessage(err)}`, 'error')
    }
  }

  const clearImportCache = async () => {
    const ok = await confirmDialog({
      title: '清理导入缓存？',
      message: '只会删除导入时留存的原始响应缓存（用于排查与重新解析），不会影响已经导入的文档、图片和备份。',
      confirmLabel: '清理缓存',
      danger: true
    })
    if (!ok) return
    try {
      await window.glitterfold.exporter.cleanupImportCache()
      toast('导入缓存已清理', 'success')
    } catch (err) {
      toast(`清理失败：${errorMessage(err)}`, 'error')
    }
  }

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="modal-card settings-card" role="dialog" aria-modal="true">
        <div className="modal-header">
          <div className="dialog-title">备份与设置</div>
          <button className="icon-btn" onClick={onClose} aria-label="关闭">
            <X size={18} />
          </button>
        </div>
        <div className="settings-body">
          <section className="settings-section">
            <h3>
              <Sparkles size={16} />
              关于拾光折
            </h3>
            <div className="about-brand">
              <span className="brand-mark">折</span>
              <div>
                <div className="about-name">
                  拾光折 <em>Glitter Fold</em>
                </div>
                <p className="about-meaning">
                  「拾光」谐音「时光」，也指拾取微光（Glitter）；「折」代表幕布的折叠功能。寓意在折叠的时光里，珍藏每一缕微光。
                </p>
              </div>
            </div>
            <p className="settings-hint">融合幕布式大纲与 eDiary 日记的本地优先笔记应用：大纲、思维导图、日记、标签与日历都保存在本机。</p>
          </section>

          <section className="settings-section">
            <h3>
              <ShieldCheck size={16} />
              数据都在本机
            </h3>
            <div className="settings-info-grid">
              <div className="info-row">
                <span className="info-label">应用版本</span>
                <span>拾光折 {appVersion || '1.0.0'}</span>
              </div>
              <div className="info-row">
                <span className="info-label">当前内容</span>
                <span>{aliveCount - diaryCount} 篇文档 · {diaryCount} 篇日记（不含回收站）</span>
              </div>
              <div className="info-row">
                <span className="info-label">最近备份</span>
                <span>{lastBackupAt ? formatTime(lastBackupAt) : '尚无备份'}</span>
              </div>
              {!mobile ? (
                <>
                  <div className="info-row info-row-path">
                    <span className="info-label">数据目录</span>
                    <code title={dataDir}>{dataDir}</code>
                  </div>
                  <div className="info-row info-row-path">
                    <span className="info-label">备份目录</span>
                    <code title={backupDir}>{backupDir}</code>
                  </div>
                </>
              ) : null}
            </div>
            <p className="settings-hint">
              {mobile
                ? '全部内容保存在手机应用私有目录，卸载应用会一并清除，请定期通过「备份到文件」导出备份。'
                : '应用每天首次启动时会自动在备份目录生成一份完整备份，并保留最近 7 份。删除的文档进入回收站；只有彻底删除后才会从数据库移除。'}
            </p>
          </section>

          <section className="settings-section">
            <h3>
              <Archive size={16} />
              备份与恢复
            </h3>
            <div className="settings-actions">
              <button className="btn btn-primary" disabled={Boolean(busy)} onClick={() => void backup()}>
                {busy === 'backup' ? '正在备份…' : mobile ? '备份到文件（.zip）' : '导出完整备份（.zip）'}
              </button>
              <button className="btn btn-soft" disabled={Boolean(busy)} onClick={() => void restore()}>
                <RotateCcw size={15} />
                从备份恢复
              </button>
              {!mobile ? (
                <button className="btn btn-ghost" onClick={() => void openDataDir()}>
                  <FolderOpen size={15} />
                  打开数据目录
                </button>
              ) : null}
            </div>
            <p className="settings-hint">
              {mobile
                ? '备份包含全部文件夹、笔记、日记、标签与图片资源。把备份文件发送到电脑后，在电脑端「从备份恢复」即可迁入；电脑端导出的备份也可以在这里恢复。'
                : '备份包含全部文件夹、笔记、日记、标签、搜索数据与图片资源；可以拷贝到其他电脑或手机，通过「从备份恢复」迁入。'}
            </p>
          </section>

          {!mobile ? (
            <section className="settings-section">
              <h3>
                <Database size={16} />
                导入缓存与快捷键
              </h3>
            <div className="settings-shortcut-grid">
              <div><kbd>Enter</kbd><span>新建同级节点</span></div>
              <div><kbd>Shift Enter</kbd><span>节点内换行</span></div>
              <div><kbd>Tab</kbd><span>缩进</span></div>
              <div><kbd>Shift Tab</kbd><span>提升层级</span></div>
              <div><kbd>Alt ↑ / ↓</kbd><span>移动节点</span></div>
              <div><kbd>Ctrl Enter</kbd><span>下方新建节点</span></div>
              <div><kbd>Ctrl K</kbd><span>全局搜索</span></div>
              <div><kbd>[] + 空格</kbd><span>在行首创建待办</span></div>
            </div>
            <div className="settings-actions">
              <button className="btn btn-ghost btn-ghost-danger" onClick={() => void clearImportCache()}>
                <Trash2 size={15} />
                清理导入缓存
              </button>
            </div>
            <p className="settings-hint">
              从幕布导入支持登录幕布账号读取，或导入官方导出的 OPML / Markdown 文件。eDiary 导入支持官方导出的 Markdown / HTML / TXT / RTF（含目录树），也支持通过 eDiary 4.4.4+ 的 MCP 只读直连 .edf 日记本；密码仅用于本次读取，不会保存。
            </p>
          </section>
          ) : null}
        </div>
        <div className="settings-foot">
          <button className="btn btn-primary" onClick={onClose}>
            完成
          </button>
        </div>
      </div>
    </div>
  )
}
