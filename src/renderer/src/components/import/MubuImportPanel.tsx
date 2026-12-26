import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  FileText,
  FileUp,
  Folder,
  FolderOpen,
  Info,
  Loader2,
  Lock,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react'
import type { ImportJobView, MubuDetectResult, MubuEntry, MubuTree } from '@shared/types'
import { errorMessage, useAppStore } from '../../store'

interface MubuImportPanelProps {
  onClose: () => void
}

type Step = 'detect' | 'tree' | 'progress' | 'report'

function collectSubtree(entry: MubuEntry): { folders: string[]; docs: string[] } {
  const folders: string[] = []
  const docs: string[] = []
  const walk = (node: MubuEntry): void => {
    if (node.kind === 'folder') {
      folders.push(node.id)
      for (const child of node.children ?? []) walk(child)
    } else {
      docs.push(node.id)
    }
  }
  walk(entry)
  return { folders, docs }
}

function collectAll(entries: MubuEntry[]): { folders: Set<string>; docs: Set<string> } {
  const folders = new Set<string>()
  const docs = new Set<string>()
  const walk = (list: MubuEntry[]): void => {
    for (const e of list) {
      if (e.kind === 'folder') {
        folders.add(e.id)
        walk(e.children ?? [])
      } else {
        docs.add(e.id)
      }
    }
  }
  walk(entries)
  return { folders, docs }
}

function fullySelectedFolderIds(entries: MubuEntry[], docs: Set<string>, folders: Set<string>): string[] {
  const result: string[] = []
  const walk = (list: MubuEntry[]): void => {
    for (const entry of list) {
      if (entry.kind !== 'folder') continue
      const sub = collectSubtree(entry)
      const allDocs = sub.docs.length > 0 && sub.docs.every((id) => docs.has(id))
      const noDocs = sub.docs.length === 0
      if (allDocs || (noDocs && folders.has(entry.id))) result.push(entry.id)
      walk(entry.children ?? [])
    }
  }
  walk(entries)
  return result
}

function isRunning(status: string): boolean {
  return status === 'pending' || status === 'running'
}

function isTerminal(status: string): boolean {
  return status === 'completed' || status === 'failed' || status === 'canceled'
}

export function MubuImportPanel({ onClose }: MubuImportPanelProps) {
  const refreshMeta = useAppStore((s) => s.refreshMeta)
  const openDocument = useAppStore((s) => s.openDocument)
  const toast = useAppStore((s) => s.toast)
  const confirmDialog = useAppStore((s) => s.confirmDialog)

  const [step, setStep] = useState<Step>('detect')
  const [detect, setDetect] = useState<MubuDetectResult | null>(null)
  const [detecting, setDetecting] = useState(false)
  const [loggingIn, setLoggingIn] = useState(false)
  const [tree, setTree] = useState<MubuTree | null>(null)
  const [loadingTree, setLoadingTree] = useState(false)
  const [selectedFolders, setSelectedFolders] = useState<Set<string>>(new Set())
  const [selectedDocs, setSelectedDocs] = useState<Set<string>>(new Set())
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const [targetName, setTargetName] = useState('幕布导入')
  const [asCopy, setAsCopy] = useState(false)
  const [job, setJob] = useState<ImportJobView | null>(null)
  const [lastJob, setLastJob] = useState<ImportJobView | null>(null)
  const [starting, setStarting] = useState(false)
  const [importingFiles, setImportingFiles] = useState(false)
  const [firstFileDocId, setFirstFileDocId] = useState<string | null>(null)
  const [autoAdvanced, setAutoAdvanced] = useState(false)
  const jobIdRef = useRef<string | null>(null)
  jobIdRef.current = job?.id ?? null

  const runDetect = useCallback(async () => {
    setDetecting(true)
    try {
      const result = await window.glitterfold.importer.mubuDetect()
      setDetect(result)
    } catch (err) {
      setDetect({ available: false, reason: errorMessage(err) })
    } finally {
      setDetecting(false)
    }
  }, [])

  useEffect(() => {
    void runDetect()
    void (async () => {
      try {
        const latest = await window.glitterfold.importer.mubuLatestJob()
        if (latest && latest.total > 0) setLastJob(latest)
      } catch {
        // ignore
      }
    })()
  }, [runDetect])

  // 进度轮询
  useEffect(() => {
    if (step !== 'progress' || !job) return
    if (job.provider === 'files' || isTerminal(job.status)) return
    const id = job.id
    const timer = setInterval(async () => {
      try {
        const next = await window.glitterfold.importer.mubuGetJob(id)
        if (next && jobIdRef.current === id) {
          setJob(next)
          if (isTerminal(next.status)) {
            void refreshMeta()
          }
        }
      } catch {
        // 单次轮询失败不打断，下一次继续
      }
    }, 500)
    return () => clearInterval(timer)
  }, [step, job?.id, job?.status, job?.provider, refreshMeta])

  // 完成后稍作停顿自动进入报告
  useEffect(() => {
    if (step === 'progress' && job && job.provider === 'mubu' && job.status === 'completed' && !autoAdvanced) {
      setAutoAdvanced(true)
      void refreshMeta()
      const t = setTimeout(() => setStep('report'), 500)
      return () => clearTimeout(t)
    }
  }, [step, job, autoAdvanced, refreshMeta])

  const startTreeLoad = async () => {
    setLoadingTree(true)
    try {
      const data = await window.glitterfold.importer.mubuFetchTree()
      setTree(data)
      const all = collectAll(data.entries)
      setSelectedFolders(all.folders)
      setSelectedDocs(all.docs)
      setCollapsed(new Set())
      setStep('tree')
    } catch (err) {
      toast(`读取幕布目录失败：${errorMessage(err)}`, 'error')
      void runDetect()
    } finally {
      setLoadingTree(false)
    }
  }

  const openMubu = async () => {
    const launched = await window.glitterfold.importer.openMubu()
    if (!launched) {
      toast('没有找到幕布桌面端，请直接使用「登录幕布（网页版）」，或手动打开幕布桌面端登录后重新检测', 'info')
    }
  }

  const loginWeb = async () => {
    if (loggingIn) return
    setLoggingIn(true)
    try {
      const ok = await window.glitterfold.importer.mubuLogin()
      if (ok) {
        toast('已登录幕布', 'success')
        await runDetect()
      } else {
        toast('登录窗口已关闭，还没有获取到幕布登录态', 'info')
        await runDetect()
      }
    } catch (err) {
      toast(`登录幕布失败：${errorMessage(err)}`, 'error')
    } finally {
      setLoggingIn(false)
    }
  }

  const importFilesFallback = async () => {
    if (importingFiles) return
    setImportingFiles(true)
    try {
      const report = await window.glitterfold.importer.importFiles()
      if (!report) return
      setFirstFileDocId(report.firstDocId)
      setJob(report.job)
      setLastJob(report.job)
      await refreshMeta()
      setStep('report')
    } catch (err) {
      toast(`导入文件失败：${errorMessage(err)}`, 'error')
    } finally {
      setImportingFiles(false)
    }
  }

  const startMubuImport = async () => {
    if (starting) return
    if (!selectedDocs.size && !selectedFolders.size) {
      toast('请至少选择一篇文档或一个文件夹', 'info')
      return
    }
    if (!targetName.trim()) {
      toast('请填写导入到的文件夹名称', 'info')
      return
    }
    setStarting(true)
    try {
      const effectiveFolders = tree ? fullySelectedFolderIds(tree.entries, selectedDocs, selectedFolders) : []
      const next = await window.glitterfold.importer.mubuStart({
        selectedFolderIds: effectiveFolders,
        selectedDocIds: [...selectedDocs],
        targetFolderName: targetName.trim(),
        asCopy
      })
      setAutoAdvanced(false)
      setJob(next)
      setLastJob(next)
      setStep('progress')
    } catch (err) {
      toast(`启动导入失败：${errorMessage(err)}`, 'error')
    } finally {
      setStarting(false)
    }
  }

  const resumeExistingJob = async (target: ImportJobView) => {
    try {
      const pending = target.items.filter((i) => ['pending', 'fetching', 'parsing', 'assets'].includes(i.status)).length
      let next: ImportJobView
      if (pending > 0 && (target.status === 'paused' || target.status === 'interrupted' || target.status === 'canceled' || target.status === 'running' || target.status === 'pending')) {
        next = await window.glitterfold.importer.mubuResumeJob(target.id)
      } else if (target.failed > 0) {
        next = await window.glitterfold.importer.mubuRetryFailed(target.id)
      } else {
        setJob(target)
        setStep('report')
        return
      }
      setAutoAdvanced(false)
      setJob(next)
      setStep('progress')
    } catch (err) {
      toast(`继续导入失败：${errorMessage(err)}`, 'error')
    }
  }

  const pauseJob = async () => {
    if (!job) return
    try {
      await window.glitterfold.importer.mubuPauseJob(job.id)
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }

  const cancelJob = async () => {
    if (!job) return
    const ok = await confirmDialog({
      title: '停止本次导入？',
      message: '已完成的文档会保留，未处理的部分以后可以继续导入。',
      confirmLabel: '停止导入',
      danger: true
    })
    if (!ok) return
    try {
      await window.glitterfold.importer.mubuCancelJob(job.id)
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }

  const retryFailed = async () => {
    if (!job) return
    try {
      const next = await window.glitterfold.importer.mubuRetryFailed(job.id)
      setAutoAdvanced(false)
      setJob(next)
      setStep('progress')
    } catch (err) {
      toast(`重试失败：${errorMessage(err)}`, 'error')
    }
  }

  const openFirstImported = async () => {
    const firstDocId = job?.items.find((i) => i.status === 'done' && i.localDocId)?.localDocId ?? firstFileDocId
    await refreshMeta()
    onClose()
    if (firstDocId) await openDocument(firstDocId)
  }

  const selectedCount = selectedDocs.size
  const docIdSet = selectedDocs
  const folderIdSet = selectedFolders

  const folderState = (entry: MubuEntry): { checked: boolean; indeterminate: boolean } => {
    const sub = collectSubtree(entry)
    const totalDocs = sub.docs.length
    const selDocs = sub.docs.filter((d) => docIdSet.has(d)).length
    const nonEmptyChildFolders = sub.folders.filter((id) => id !== entry.id)
    const selChildFolders = nonEmptyChildFolders.filter((id) => folderIdSet.has(id)).length
    const selfSelected = folderIdSet.has(entry.id)
    if (totalDocs === 0) {
      return { checked: selfSelected, indeterminate: false }
    }
    if (selDocs === totalDocs) return { checked: true, indeterminate: false }
    if (selDocs > 0 || selfSelected || selChildFolders > 0) return { checked: false, indeterminate: true }
    return { checked: false, indeterminate: false }
  }

  const toggleFolder = (entry: MubuEntry) => {
    const sub = collectSubtree(entry)
    const state = folderState(entry)
    const remove = state.checked || sub.docs.length > 0 && sub.docs.every((d) => docIdSet.has(d))
    setSelectedFolders((prev) => {
      const next = new Set(prev)
      for (const id of sub.folders) {
        if (remove) next.delete(id)
        else next.add(id)
      }
      return next
    })
    setSelectedDocs((prev) => {
      const next = new Set(prev)
      for (const id of sub.docs) {
        if (remove) next.delete(id)
        else next.add(id)
      }
      return next
    })
  }

  const toggleDoc = (id: string) => {
    setSelectedDocs((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const toggleCollapse = (id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const selectAll = () => {
    if (!tree) return
    const all = collectAll(tree.entries)
    const allOn = all.docs.size === selectedDocs.size && all.folders.size === selectedFolders.size
    if (allOn) {
      setSelectedDocs(new Set())
      setSelectedFolders(new Set())
    } else {
      setSelectedDocs(all.docs)
      setSelectedFolders(all.folders)
    }
  }

  const warningCount = useMemo(
    () => (job ? job.items.reduce((sum, i) => sum + i.warnings.length + (i.error && i.status !== 'skipped' ? 1 : 0), 0) : 0),
    [job]
  )

  const renderEntries = (entries: MubuEntry[], depth: number): React.ReactNode => {
    return entries.map((entry) => {
      if (entry.kind === 'folder') {
        const state = folderState(entry)
        const isCollapsed = collapsed.has(entry.id)
        const sub = collectSubtree(entry)
        return (
          <div key={`f-${entry.id}`}>
            <div className="import-tree-row" style={{ paddingLeft: 12 + depth * 18 }}>
              <button className="import-caret" onClick={() => toggleCollapse(entry.id)} tabIndex={-1}>
                {isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
              </button>
              <input
                type="checkbox"
                checked={state.checked}
                ref={(el) => {
                  if (el) el.indeterminate = state.indeterminate
                }}
                onChange={() => toggleFolder(entry)}
              />
              {isCollapsed ? <Folder size={15} className="folder-icon" /> : <FolderOpen size={15} className="folder-icon" />}
              <span className="import-name">{entry.name}</span>
              <span className="import-count">{sub.docs.length} 篇</span>
            </div>
            {!isCollapsed ? renderEntries(entry.children ?? [], depth + 1) : null}
          </div>
        )
      }
      return (
        <div key={`d-${entry.id}`} className="import-tree-row" style={{ paddingLeft: 12 + depth * 18 + 22 }}>
          <input type="checkbox" checked={docIdSet.has(entry.id)} onChange={() => toggleDoc(entry.id)} />
          <FileText size={15} className="doc-icon" />
          <span className="import-name">{entry.name}</span>
          {entry.encrypted ? (
            <span className="import-lock">
              <Lock size={12} /> 加密
            </span>
          ) : null}
        </div>
      )
    })
  }

  const titleText =
    step === 'detect'
      ? '从幕布导入'
      : step === 'tree'
        ? '选择要导入的内容'
        : step === 'progress'
          ? '正在导入'
          : '导入结果'

  const canResumeLast =
    lastJob &&
    lastJob.provider === 'mubu' &&
    !(lastJob.status === 'completed' && lastJob.failed === 0) &&
    (lastJob.status !== 'completed' || lastJob.failed > 0)

  return (
    <div className="import-panel">
      <div className="import-panel-head">
        <span>{titleText}</span>
        {step === 'tree' && tree?.accountName ? <em>幕布账号：{tree.accountName}</em> : null}
      </div>

        {step === 'detect' ? (
          <div className="import-body">
            <div className="privacy-note">
              <ShieldCheck size={16} />
              <span>
                登录在幕布官方页面中由你本人完成，本应用不读取也不保存你的密码；获取到的登录态只留在内存里，用于向幕布读取<strong>你自己账号</strong>的文档，不会上传到任何其他服务。
              </span>
            </div>

            <div className="detect-card">
              {detecting ? (
                <div className="detect-loading">
                  <Loader2 size={20} className="spin" />
                  <span>正在检测本机幕布登录态…</span>
                </div>
              ) : detect?.available ? (
                <>
                  <div className="detect-status detect-ok">
                    <CheckCircle2 size={20} />
                    <div>
                      <div className="detect-title">已检测到幕布桌面端登录态</div>
                      <div className="detect-desc">当前账号：{detect.accountName || '幕布账号'}</div>
                    </div>
                  </div>
                  <button className="btn btn-primary btn-lg" disabled={loadingTree} onClick={() => void startTreeLoad()}>
                    {loadingTree ? <Loader2 size={16} className="spin" /> : <Download size={16} />}
                    {loadingTree ? '正在读取目录…' : '读取幕布目录'}
                  </button>
                </>
              ) : (
                <>
                  <div className="detect-status detect-warn">
                    <AlertTriangle size={20} />
                    <div>
                      <div className="detect-title">还没有可用的幕布登录态</div>
                      <div className="detect-desc">{detect?.reason || '请打开幕布桌面端登录后再试'}</div>
                    </div>
                  </div>
                  <ol className="detect-steps">
                    <li>点下方「登录幕布（网页版）」，在弹出的幕布官方页面里由你本人登录；登录成功后窗口会自动关闭。</li>
                    <li>如果你平时使用幕布桌面端：打开桌面端并登录，再点「重新检测」。</li>
                    <li>如果暂时不方便登录，可以改用幕布官方导出的 OPML / Markdown 文件导入。</li>
                  </ol>
                  <div className="detect-actions">
                    <button className="btn btn-primary" disabled={loggingIn} onClick={() => void loginWeb()}>
                      {loggingIn ? <Loader2 size={15} className="spin" /> : <ShieldCheck size={15} />}
                      {loggingIn ? '等待你在幕布窗口完成登录…' : '登录幕布（网页版）'}
                    </button>
                    <button className="btn btn-soft" disabled={loggingIn} onClick={() => void openMubu()}>
                      打开幕布桌面端
                    </button>
                    <button className="btn btn-ghost" disabled={loggingIn} onClick={() => void runDetect()}>
                      <RefreshCw size={15} />
                      重新检测
                    </button>
                  </div>
                  {loggingIn ? (
                    <div className="detect-login-tip">
                      幕布登录窗口已打开（在应用窗口前方）。完成登录后无需其他操作，登录窗口会自动关闭并继续。
                    </div>
                  ) : null}
                </>
              )}
            </div>

            {canResumeLast && lastJob ? (
              <div className="resume-card">
                <div className="resume-info">
                  <div className="resume-title">上次导入：{lastJob.targetFolderName || '幕布导入'}</div>
                  <div className="resume-desc">
                    共 {lastJob.total} 篇，成功 {lastJob.succeeded} 篇
                    {lastJob.failed ? `，失败 ${lastJob.failed} 篇` : ''}
                    {lastJob.skipped ? `，跳过 ${lastJob.skipped} 篇` : ''}
                    {lastJob.status === 'paused'
                      ? '（已暂停）'
                      : lastJob.status === 'interrupted' || lastJob.status === 'canceled'
                        ? '（未完成）'
                        : lastJob.status === 'failed'
                          ? '（因错误中断）'
                          : ''}
                  </div>
                </div>
                <div className="resume-actions">
                  <button className="btn btn-soft btn-small" onClick={() => { setJob(lastJob); setStep('report') }}>
                    查看结果
                  </button>
                  <button className="btn btn-primary btn-small" onClick={() => void resumeExistingJob(lastJob)}>
                    <Play size={14} />
                    继续上次导入
                  </button>
                </div>
              </div>
            ) : null}

            <div className="fallback-row">
              <div>
                <div className="fallback-title">改用幕布官方导出文件</div>
                <div className="fallback-desc">支持一次选择多份 .opml 或 .md；官方导出通常不含图片和备注，导入后会列出缺失项。</div>
              </div>
              <button className="btn btn-ghost" disabled={importingFiles} onClick={() => void importFilesFallback()}>
                {importingFiles ? <Loader2 size={15} className="spin" /> : <FileUp size={15} />}
                选择文件
              </button>
            </div>
          </div>
        ) : null}

        {step === 'tree' && tree ? (
          <>
            <div className="import-tree-toolbar">
              <div className="import-tree-summary">
                共 {tree.folderCount} 个文件夹、{tree.docCount} 篇文档 · 已选 <strong>{selectedCount}</strong> 篇
              </div>
              <button className="btn btn-ghost btn-small" onClick={selectAll}>
                {selectedDocs.size === collectAll(tree.entries).docs.size && selectedFolders.size === collectAll(tree.entries).folders.size
                  ? '取消全选'
                  : '全选'}
              </button>
            </div>
            <div className="import-tree">
              {tree.entries.length ? renderEntries(tree.entries, 0) : <div className="import-empty">幕布根目录里没有找到文档或文件夹</div>}
            </div>
            <div className="import-options">
              <label className="import-field">
                <span>导入到新文件夹</span>
                <input
                  className="text-input"
                  value={targetName}
                  maxLength={60}
                  onChange={(e) => setTargetName(e.target.value)}
                  placeholder="幕布导入"
                />
              </label>
              <label className="import-checkbox">
                <input type="checkbox" checked={asCopy} onChange={(e) => setAsCopy(e.target.checked)} />
                <span>
                  已导入过的文档也导入为新副本
                  <em>默认会跳过已导入的文档，且永远不会覆盖你在拾光折里编辑过的内容。</em>
                </span>
              </label>
            </div>
            <div className="import-foot">
              <button className="btn btn-ghost" onClick={() => setStep('detect')}>
                返回
              </button>
              <div className="import-foot-right">
                <button className="btn btn-ghost" onClick={() => setStep('detect')}>
                  取消
                </button>
                <button className="btn btn-primary" disabled={starting} onClick={() => void startMubuImport()}>
                  {starting ? <Loader2 size={15} className="spin" /> : <Download size={15} />}
                  开始导入 {selectedCount} 篇
                </button>
              </div>
            </div>
          </>
        ) : null}

        {step === 'progress' && job ? (
          <div className="import-body">
            <div className="progress-head">
              <div>
                <div className="progress-target">目标文件夹：{job.targetFolderName || '幕布导入'}</div>
                <div className="progress-status-line">
                  {job.status === 'running' || job.status === 'pending'
                    ? job.currentItem
                      ? `正在导入：${job.currentItem}`
                      : '正在准备…'
                    : job.status === 'paused'
                      ? '已暂停，点击「继续」恢复导入'
                      : job.status === 'completed'
                        ? '导入完成'
                        : job.status === 'canceled'
                          ? '已停止，已完成的内容会保留'
                          : job.status === 'failed'
                            ? `导入中断：${job.error || '登录态可能已失效'}`
                            : '导入已中断'}
                </div>
              </div>
              <div className="progress-num">
                {job.processed} / {job.total}
              </div>
            </div>
            <div className="progress-bar">
              <div className="progress-fill" style={{ width: `${job.total ? Math.min(100, (job.processed / job.total) * 100) : 0}%` }} />
            </div>
            <div className="progress-counts">
              <span className="pc pc-ok">成功 {job.succeeded}</span>
              <span className="pc">跳过 {job.skipped}</span>
              <span className={job.failed ? 'pc pc-fail' : 'pc'}>失败 {job.failed}</span>
            </div>

            {job.error ? (
              <div className="progress-error">
                <AlertTriangle size={16} />
                <span>{job.error}</span>
              </div>
            ) : null}

            <div className="progress-log">
              {job.items
                .filter((i) => i.status === 'done' || i.status === 'failed' || i.status === 'skipped')
                .slice(-8)
                .reverse()
                .map((item) => (
                  <div key={item.id} className={`progress-log-row is-${item.status}`}>
                    <span className="log-icon">
                      {item.status === 'done' ? <CheckCircle2 size={14} /> : item.status === 'failed' ? <AlertTriangle size={14} /> : <Info size={14} />}
                    </span>
                    <span className="log-name">{item.sourceName}</span>
                    <span className="log-state">
                      {item.status === 'done'
                        ? item.warnings.length
                          ? `已导入（${item.warnings.length} 条提醒）`
                          : '已导入'
                        : item.status === 'failed'
                          ? item.error || '失败'
                          : item.error || '已存在，跳过'}
                    </span>
                  </div>
                ))}
              {!job.items.some((i) => ['done', 'failed', 'skipped'].includes(i.status)) ? (
                <div className="progress-log-empty">正在读取第一篇文档…</div>
              ) : null}
            </div>

            <div className="import-foot">
              <button
                className="btn btn-ghost"
                onClick={async () => {
                  await refreshMeta()
                  onClose()
                }}
              >
                后台继续，先关闭
              </button>
              <div className="import-foot-right">
                {isRunning(job.status) ? (
                  <>
                    <button className="btn btn-ghost btn-ghost-danger" onClick={() => void cancelJob()}>
                      停止导入
                    </button>
                    <button className="btn btn-soft" onClick={() => void pauseJob()}>
                      <Pause size={15} />
                      暂停
                    </button>
                  </>
                ) : null}
                {job.status === 'paused' ? (
                  <>
                    <button className="btn btn-ghost btn-ghost-danger" onClick={() => void cancelJob()}>
                      停止导入
                    </button>
                    <button className="btn btn-primary" onClick={() => void resumeExistingJob(job)}>
                      <Play size={15} />
                      继续导入
                    </button>
                  </>
                ) : null}
                {isTerminal(job.status) ? (
                  <button className="btn btn-primary" onClick={() => setStep('report')}>
                    查看结果
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        ) : null}

        {step === 'report' && job ? (
          <div className="import-body">
            <div className="report-summary">
              <div className="report-stat report-ok">
                <span className="report-num">{job.succeeded}</span>
                <span>成功导入</span>
              </div>
              <div className="report-stat">
                <span className="report-num">{job.skipped}</span>
                <span>已存在跳过</span>
              </div>
              <div className={`report-stat ${job.failed ? 'report-fail' : ''}`}>
                <span className="report-num">{job.failed}</span>
                <span>失败</span>
              </div>
              <div className="report-stat">
                <span className="report-num">{warningCount}</span>
                <span>提醒 / 降级</span>
              </div>
            </div>

            {job.status === 'failed' && job.error ? (
              <div className="progress-error">
                <AlertTriangle size={16} />
                <span>{job.error}</span>
              </div>
            ) : null}

            <div className="report-folder-line">
              导入位置：<strong>{job.targetFolderName || '幕布导入'}</strong>
              {job.provider === 'files' ? ' · 来源：官方导出文件' : ' · 来源：幕布账号'}
            </div>

            <div className="report-list">
              {job.items
                .filter((i) => i.status === 'failed' || i.warnings.length > 0 || (i.status === 'skipped' && i.error))
                .map((item) => (
                  <div key={item.id} className={`report-row is-${item.status}`}>
                    <div className="report-row-head">
                      {item.status === 'failed' ? <AlertTriangle size={15} /> : <Info size={15} />}
                      <span className="report-row-name">{item.sourceName}</span>
                      <span className="report-row-status">
                        {item.status === 'failed' ? '失败' : item.status === 'skipped' ? '跳过' : '部分内容已降级'}
                      </span>
                    </div>
                    {item.error ? <div className="report-row-msg">{item.error}</div> : null}
                    {item.warnings.slice(0, 6).map((w, idx) => (
                      <div key={idx} className="report-row-warn">
                        · {w}
                      </div>
                    ))}
                    {item.warnings.length > 6 ? <div className="report-row-warn">· 还有 {item.warnings.length - 6} 条提醒…</div> : null}
                  </div>
                ))}
              {!job.items.some((i) => i.status === 'failed' || i.warnings.length > 0 || (i.status === 'skipped' && i.error)) ? (
                <div className="report-clean">
                  <CheckCircle2 size={18} />
                  <span>
                    {job.succeeded > 0
                      ? '所有选中的内容都已顺利导入，没有需要处理的失败项或降级提醒。'
                      : '没有导入新的文档。已存在的文档被跳过，你可以勾选「导入为新副本」再试一次。'}
                  </span>
                </div>
              ) : null}
            </div>

            <div className="import-foot">
              <button className="btn btn-ghost" onClick={onClose}>
                完成并关闭
              </button>
              <div className="import-foot-right">
                {job.failed > 0 && job.provider === 'mubu' ? (
                  <button className="btn btn-soft" onClick={() => void retryFailed()}>
                    <RotateCcw size={15} />
                    重试失败项（{job.failed}）
                  </button>
                ) : null}
                {job.items.some((i) => i.status === 'skipped' || i.status === 'done') ? (
                  <button className="btn btn-primary" onClick={() => void openFirstImported()}>
                    打开导入的文档
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        ) : null}
    </div>
  )
}
