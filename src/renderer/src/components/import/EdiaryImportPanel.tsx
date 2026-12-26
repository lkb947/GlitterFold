import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  BookOpen,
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
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck
} from 'lucide-react'
import type { EdiaryDetectResult, EdiaryEntry, EdiaryTree, ImportJobView } from '@shared/types'
import { errorMessage, useAppStore } from '../../store'

interface EdiaryImportPanelProps {
  onClose: () => void
}

type Step = 'setup' | 'tree' | 'progress' | 'report'
type ExportMode = 'files' | 'folder'

function collectSubtree(entry: EdiaryEntry): { folders: string[]; diaries: string[]; docs: string[] } {
  const folders: string[] = []
  const diaries: string[] = []
  const docs: string[] = []
  const walk = (node: EdiaryEntry): void => {
    if (node.kind === 'folder') {
      folders.push(node.id)
      for (const child of node.children ?? []) walk(child)
    } else if (node.kind === 'diary') {
      diaries.push(node.id)
    } else {
      docs.push(node.id)
    }
  }
  walk(entry)
  return { folders, diaries, docs }
}

function collectAll(entries: EdiaryEntry[]): { folders: Set<string>; diaries: Set<string>; docs: Set<string> } {
  const folders = new Set<string>()
  const diaries = new Set<string>()
  const docs = new Set<string>()
  const walk = (list: EdiaryEntry[]): void => {
    for (const entry of list) {
      if (entry.kind === 'folder') {
        folders.add(entry.id)
        walk(entry.children ?? [])
      } else if (entry.kind === 'diary') {
        diaries.add(entry.id)
      } else {
        docs.add(entry.id)
      }
    }
  }
  walk(entries)
  return { folders, diaries, docs }
}

function isRunning(status: string): boolean {
  return status === 'pending' || status === 'running'
}

function isTerminal(status: string): boolean {
  return status === 'completed' || status === 'failed' || status === 'canceled'
}

function sourceLabel(job: ImportJobView): string {
  if (job.provider === 'ediary') return '来源：eDiary 日记本（直连）'
  if (job.provider === 'ediary-files') return '来源：eDiary 导出文件'
  if (job.provider === 'mubu') return '来源：幕布账号'
  return '来源：幕布官方导出文件'
}

export function EdiaryImportPanel({ onClose }: EdiaryImportPanelProps) {
  const refreshMeta = useAppStore((s) => s.refreshMeta)
  const openDocument = useAppStore((s) => s.openDocument)
  const toast = useAppStore((s) => s.toast)
  const confirmDialog = useAppStore((s) => s.confirmDialog)

  const [step, setStep] = useState<Step>('setup')
  const [detect, setDetect] = useState<EdiaryDetectResult | null>(null)
  const [detecting, setDetecting] = useState(false)
  const [exePath, setExePath] = useState('')
  const [edfPath, setEdfPath] = useState('')
  const [password, setPassword] = useState('')
  const [tree, setTree] = useState<EdiaryTree | null>(null)
  const [loadingTree, setLoadingTree] = useState(false)
  const [selectedDiaries, setSelectedDiaries] = useState<Set<string>>(new Set())
  const [selectedDocs, setSelectedDocs] = useState<Set<string>>(new Set())
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const [targetName, setTargetName] = useState('eDiary 导入')
  const [asCopy, setAsCopy] = useState(false)
  const [job, setJob] = useState<ImportJobView | null>(null)
  const [lastJob, setLastJob] = useState<ImportJobView | null>(null)
  const [starting, setStarting] = useState(false)
  const [autoAdvanced, setAutoAdvanced] = useState(false)
  const [exportingMode, setExportingMode] = useState<ExportMode | null>(null)
  const [firstFileDocId, setFirstFileDocId] = useState<string | null>(null)
  const jobIdRef = useRef<string | null>(null)
  jobIdRef.current = job?.id ?? null

  const runDetect = useCallback(async () => {
    setDetecting(true)
    try {
      const result = await window.glitterfold.importer.ediaryDetect()
      setDetect(result)
      if (result.exePath) setExePath((prev) => prev || result.exePath || '')
      if (result.edfFiles.length) {
        setEdfPath((prev) => prev || result.edfFiles[0] || '')
      }
    } catch (err) {
      setDetect({ available: false, supported: false, edfFiles: [], reason: errorMessage(err) })
    } finally {
      setDetecting(false)
    }
  }, [])

  useEffect(() => {
    void runDetect()
    void (async () => {
      try {
        const latest = await window.glitterfold.importer.ediaryLatestJob()
        if (latest && latest.total > 0) setLastJob(latest)
      } catch {
        // ignore
      }
    })()
  }, [runDetect])

  useEffect(() => {
    if (step !== 'progress' || !job) return
    if (job.provider !== 'ediary' || isTerminal(job.status)) return
    const id = job.id
    const timer = setInterval(async () => {
      try {
        const next = await window.glitterfold.importer.ediaryGetJob(id)
        if (next && jobIdRef.current === id) {
          setJob(next)
          if (isTerminal(next.status)) void refreshMeta()
        }
      } catch {
        // ignore single poll failure
      }
    }, 500)
    return () => clearInterval(timer)
  }, [step, job?.id, job?.status, job?.provider, refreshMeta])

  useEffect(() => {
    if (step === 'progress' && job && job.provider === 'ediary' && job.status === 'completed' && !autoAdvanced) {
      setAutoAdvanced(true)
      void refreshMeta()
      const t = setTimeout(() => setStep('report'), 500)
      return () => clearTimeout(t)
    }
    return undefined
  }, [step, job, autoAdvanced, refreshMeta])

  const chooseExe = async () => {
    try {
      const picked = await window.glitterfold.importer.ediaryPickExe()
      if (picked) {
        setExePath(picked)
        await runDetect()
        setExePath(picked)
      }
    } catch (err) {
      toast(`选择 eDiary 程序失败：${errorMessage(err)}`, 'error')
    }
  }

  const chooseEdf = async () => {
    try {
      const picked = await window.glitterfold.importer.ediaryPickFile()
      if (picked) setEdfPath(picked)
    } catch (err) {
      toast(`选择日记本失败：${errorMessage(err)}`, 'error')
    }
  }

  const openTree = async () => {
    if (loadingTree) return
    if (!exePath) {
      toast('请先选择 eDiary 程序（eDiary.exe）', 'info')
      return
    }
    if (!edfPath) {
      toast('请先选择 eDiary 日记本（.edf）', 'info')
      return
    }
    setLoadingTree(true)
    try {
      const data = await window.glitterfold.importer.ediaryFetchTree({ exePath, edfPath, password: password || undefined })
      setTree(data)
      const all = collectAll(data.entries)
      setSelectedDiaries(all.diaries)
      setSelectedDocs(all.docs)
      setCollapsed(new Set())
      setStep('tree')
    } catch (err) {
      toast(`读取 eDiary 日记本失败：${errorMessage(err)}`, 'error')
      void runDetect()
    } finally {
      setLoadingTree(false)
    }
  }

  const startImport = async () => {
    if (starting) return
    if (!selectedDiaries.size && !selectedDocs.size) {
      toast('请至少选择一篇日记或文档', 'info')
      return
    }
    if (!targetName.trim()) {
      toast('请填写导入到的文件夹名称', 'info')
      return
    }
    setStarting(true)
    try {
      const next = await window.glitterfold.importer.ediaryStart({
        exePath,
        edfPath,
        password: password || undefined,
        selectedDiaryIds: [...selectedDiaries],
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
      const pending = target.items.filter((i) => ['pending', 'fetching', 'parsing'].includes(i.status)).length
      let next: ImportJobView
      if (pending > 0 && ['paused', 'interrupted', 'canceled', 'running', 'pending'].includes(target.status)) {
        next = await window.glitterfold.importer.ediaryResumeJob(target.id, password || undefined)
      } else if (target.failed > 0) {
        next = await window.glitterfold.importer.ediaryRetryFailed(target.id, password || undefined)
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
      await window.glitterfold.importer.ediaryPauseJob(job.id)
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }

  const cancelJob = async () => {
    if (!job) return
    const ok = await confirmDialog({
      title: '停止本次 eDiary 导入？',
      message: '已导入的内容会保留，未处理的部分以后可以继续导入（加密日记本需重新输入密码）。',
      confirmLabel: '停止导入',
      danger: true
    })
    if (!ok) return
    try {
      await window.glitterfold.importer.ediaryCancelJob(job.id)
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }

  const retryFailed = async () => {
    if (!job) return
    try {
      const next = await window.glitterfold.importer.ediaryRetryFailed(job.id, password || undefined)
      setAutoAdvanced(false)
      setJob(next)
      setStep('progress')
    } catch (err) {
      toast(`重试失败：${errorMessage(err)}`, 'error')
    }
  }

  const importExportFiles = async (mode: ExportMode) => {
    if (exportingMode) return
    setExportingMode(mode)
    try {
      const report =
        mode === 'files'
          ? await window.glitterfold.importer.importEdiaryFiles()
          : await window.glitterfold.importer.importEdiaryFolder()
      if (!report) return
      setFirstFileDocId(report.firstDocId)
      setJob(report.job)
      setLastJob(report.job)
      await refreshMeta()
      setStep('report')
    } catch (err) {
      toast(`导入 eDiary 导出文件失败：${errorMessage(err)}`, 'error')
    } finally {
      setExportingMode(null)
    }
  }

  const openFirstImported = async () => {
    const firstDocId = job?.items.find((i) => i.status === 'done' && i.localDocId)?.localDocId ?? firstFileDocId
    await refreshMeta()
    onClose()
    if (firstDocId) await openDocument(firstDocId)
  }

  const selectedCount = selectedDiaries.size + selectedDocs.size
  const currentDetect = detect
  const edfOptions = useMemo(() => {
    const list = [...(currentDetect?.edfFiles ?? [])]
    if (edfPath && !list.includes(edfPath)) list.unshift(edfPath)
    return list
  }, [currentDetect, edfPath])

  const folderState = (entry: EdiaryEntry): { checked: boolean; indeterminate: boolean } => {
    const sub = collectSubtree(entry)
    const total = sub.diaries.length + sub.docs.length
    if (!total) return { checked: false, indeterminate: false }
    const sel =
      sub.diaries.filter((id) => selectedDiaries.has(id)).length + sub.docs.filter((id) => selectedDocs.has(id)).length
    if (sel === total) return { checked: true, indeterminate: false }
    if (sel > 0) return { checked: false, indeterminate: true }
    return { checked: false, indeterminate: false }
  }

  const toggleFolder = (entry: EdiaryEntry) => {
    const sub = collectSubtree(entry)
    const state = folderState(entry)
    const remove = state.checked
    setSelectedDiaries((prev) => {
      const next = new Set(prev)
      for (const id of sub.diaries) {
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

  const toggleEntry = (entry: EdiaryEntry) => {
    const updater = (prev: Set<string>): Set<string> => {
      const next = new Set(prev)
      if (next.has(entry.id)) next.delete(entry.id)
      else next.add(entry.id)
      return next
    }
    if (entry.kind === 'diary') setSelectedDiaries(updater)
    else setSelectedDocs(updater)
  }

  const toggleCollapse = (id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const allCounts = tree ? collectAll(tree.entries) : null
  const selectAll = () => {
    if (!tree || !allCounts) return
    const allOn =
      selectedDiaries.size === allCounts.diaries.size && selectedDocs.size === allCounts.docs.size && selectedCount > 0
    if (allOn) {
      setSelectedDiaries(new Set())
      setSelectedDocs(new Set())
    } else {
      setSelectedDiaries(new Set(allCounts.diaries))
      setSelectedDocs(new Set(allCounts.docs))
    }
  }

  const warningCount = useMemo(
    () => (job ? job.items.reduce((sum, i) => sum + i.warnings.length + (i.error && i.status !== 'skipped' ? 1 : 0), 0) : 0),
    [job]
  )

  const renderEntries = (entries: EdiaryEntry[], depth: number): React.ReactNode => {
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
              <span className="import-count">{sub.diaries.length + sub.docs.length} 篇</span>
            </div>
            {!isCollapsed ? renderEntries(entry.children ?? [], depth + 1) : null}
          </div>
        )
      }
      const isDiary = entry.kind === 'diary'
      const checked = isDiary ? selectedDiaries.has(entry.id) : selectedDocs.has(entry.id)
      return (
        <div key={`e-${entry.id}`} className="import-tree-row" style={{ paddingLeft: 12 + depth * 18 + 22 }}>
          <input type="checkbox" checked={checked} onChange={() => toggleEntry(entry)} />
          {isDiary ? <BookOpen size={15} className="doc-icon" /> : <FileText size={15} className="doc-icon" />}
          <span className="import-name">{entry.name}</span>
          {isDiary && entry.date ? <span className="import-count">{entry.date}</span> : null}
        </div>
      )
    })
  }

  const canResumeLast =
    lastJob &&
    lastJob.provider === 'ediary' &&
    !(lastJob.status === 'completed' && lastJob.failed === 0) &&
    (lastJob.status !== 'completed' || lastJob.failed > 0)

  const panelTitle =
    step === 'setup'
      ? '从 eDiary 导入'
      : step === 'tree'
        ? '选择要导入的日记与文档'
        : step === 'progress'
          ? '正在导入'
          : '导入结果'

  const renderStatusActions = (target: ImportJobView) => {
    const needsPassword = target.provider === 'ediary' && (target.status === 'paused' || target.status === 'interrupted' || target.status === 'failed')
    return needsPassword ? (
      <div className="ediary-file-row">
        <label>日记本密码（如已加密）</label>
        <input
          type="password"
          className="ediary-input"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="未加密或本次会话已打开可留空"
          autoComplete="off"
        />
      </div>
    ) : null
  }

  return (
    <div className="import-panel">
      <div className="import-panel-head">
        <span>{panelTitle}</span>
        {step === 'tree' && tree ? <em>{tree.fileName}</em> : null}
      </div>

      {step === 'setup' ? (
        <div className="import-body">
          <div className="privacy-note">
            <ShieldCheck size={16} />
            <span>
              直连读取通过你本机 eDiary 4.4.4+ 自带的 MCP 接口，只使用<strong>只读操作</strong>，不会修改你的 `.edf` 日记本；密码仅用于本次打开，不保存、不上传。
            </span>
          </div>

          <div className="ediary-section">
            <div className="ediary-section-title">
              <Download size={15} />
              直连 eDiary 日记本（.edf）
            </div>

            {detecting ? (
              <div className="detect-loading">
                <Loader2 size={18} className="spin" />
                <span>正在检测本机 eDiary…</span>
              </div>
            ) : detect?.available && detect.supported ? (
              <>
                <div className="detect-status detect-ok">
                  <CheckCircle2 size={20} />
                  <div>
                    <div className="detect-title">已检测到 eDiary{detect.version ? ` ${detect.version}` : ''}</div>
                    <div className="detect-desc" title={detect.exePath}>
                      {detect.exePath}
                    </div>
                  </div>
                </div>
                <div className="ediary-file-row">
                  <label>日记本文件</label>
                  {edfOptions.length ? (
                    <select className="ediary-input" value={edfPath} onChange={(e) => setEdfPath(e.target.value)}>
                      {edfOptions.map((file) => (
                        <option key={file} value={file}>
                          {file}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      className="ediary-input"
                      value={edfPath}
                      onChange={(e) => setEdfPath(e.target.value)}
                      placeholder="选择或填写 .edf 日记本路径"
                    />
                  )}
                  <button className="btn btn-ghost btn-small" onClick={() => void chooseEdf()}>
                    选择 .edf
                  </button>
                </div>
                <div className="ediary-file-row">
                  <label>日记本密码</label>
                  <input
                    type="password"
                    className="ediary-input"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="未加密可留空；仅用于本次读取，不保存"
                    autoComplete="off"
                  />
                </div>
                <div className="ediary-actions">
                  <button className="btn btn-primary" disabled={loadingTree || !exePath || !edfPath} onClick={() => void openTree()}>
                    {loadingTree ? <Loader2 size={15} className="spin" /> : <Download size={15} />}
                    {loadingTree ? '正在读取目录…' : '读取日记目录'}
                  </button>
                  <button className="btn btn-ghost" onClick={() => void chooseExe()}>
                    选择 eDiary 程序
                  </button>
                  <button className="btn btn-ghost" onClick={() => void runDetect()}>
                    <RefreshCw size={15} />
                    重新检测
                  </button>
                </div>
              </>
            ) : detect?.available ? (
              <>
                <div className="detect-status detect-warn">
                  <AlertTriangle size={20} />
                  <div>
                    <div className="detect-title">当前 eDiary 不支持直连读取</div>
                    <div className="detect-desc">{detect.reason || '需要 eDiary 4.4.4 及以上版本'}</div>
                  </div>
                </div>
                <div className="ediary-actions">
                  <button className="btn btn-soft" onClick={() => void chooseExe()}>
                    选择 eDiary 程序
                  </button>
                  <button className="btn btn-ghost" onClick={() => void runDetect()}>
                    <RefreshCw size={15} />
                    重新检测
                  </button>
                </div>
                <p className="ediary-hint">
                  升级 eDiary 到 4.4.4 及以上版本后可直连读取；也可以直接使用下方「导入 eDiary 导出文件」。
                </p>
              </>
            ) : (
              <>
                <div className="detect-status detect-warn">
                  <AlertTriangle size={20} />
                  <div>
                    <div className="detect-title">没有找到 eDiary</div>
                    <div className="detect-desc">{detect?.reason || '请选择 eDiary.exe（需要 4.4.4 及以上版本）'}</div>
                  </div>
                </div>
                <div className="ediary-actions">
                  <button className="btn btn-soft" onClick={() => void chooseExe()}>
                    选择 eDiary 程序
                  </button>
                  <button className="btn btn-ghost" onClick={() => void runDetect()}>
                    <RefreshCw size={15} />
                    重新检测
                  </button>
                </div>
              </>
            )}
          </div>

          {canResumeLast && lastJob ? (
            <div className="resume-card">
              <div className="resume-info">
                <div className="resume-title">上次 eDiary 导入：{lastJob.targetFolderName || 'eDiary 导入'}</div>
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
                {lastJob.provider === 'ediary' && (lastJob.status === 'paused' || lastJob.status === 'interrupted') ? (
                  <div className="ediary-file-row">
                    <label>日记本密码（如已加密）</label>
                    <input
                      type="password"
                      className="ediary-input"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="可留空"
                      autoComplete="off"
                    />
                  </div>
                ) : null}
              </div>
              <div className="resume-actions">
                <button
                  className="btn btn-soft btn-small"
                  onClick={() => {
                    setJob(lastJob)
                    setStep('report')
                  }}
                >
                  查看结果
                </button>
                <button className="btn btn-primary btn-small" onClick={() => void resumeExistingJob(lastJob)}>
                  <Play size={14} />
                  继续上次导入
                </button>
              </div>
            </div>
          ) : null}

          <div className="ediary-section">
            <div className="ediary-section-title">
              <FileUp size={15} />
              导入 eDiary 导出文件
            </div>
            <p className="ediary-section-desc">
              在 eDiary 中选择「高级 → 导出」导出 Markdown / HTML / TXT / RTF。推荐用「以树形目录结构方式导出」：选择导出文件夹可保留目录层级与分篇，文件名或标题中的日期会识别为日记；单文件合并导出会作为一篇导入。
            </p>
            <div className="ediary-actions">
              <button className="btn btn-soft" disabled={Boolean(exportingMode)} onClick={() => void importExportFiles('files')}>
                {exportingMode === 'files' ? <Loader2 size={15} className="spin" /> : <FileText size={15} />}
                选择文件
              </button>
              <button className="btn btn-soft" disabled={Boolean(exportingMode)} onClick={() => void importExportFiles('folder')}>
                {exportingMode === 'folder' ? <Loader2 size={15} className="spin" /> : <FolderOpen size={15} />}
                选择文件夹
              </button>
            </div>
            <p className="ediary-hint">
              RTF 会降级为纯文本（保留文字与段落）；Markdown / HTML 支持标题、列表、引用、代码块、表格与相对路径图片（图片会存入本地资源）。
            </p>
          </div>
        </div>
      ) : null}

      {step === 'tree' && tree ? (
        <>
          <div className="import-tree-toolbar">
            <div className="import-tree-summary">
              共 {tree.diaryCount} 篇日记、{tree.docCount} 篇文档 · 已选 <strong>{selectedCount}</strong> 篇
            </div>
            <button className="btn btn-ghost btn-small" onClick={selectAll}>
              {allCounts && selectedDiaries.size === allCounts.diaries.size && selectedDocs.size === allCounts.docs.size && selectedCount > 0
                ? '取消全选'
                : '全选'}
            </button>
          </div>
          <div className="import-tree">
            {tree.entries.length ? (
              renderEntries(tree.entries, 0)
            ) : (
              <div className="import-empty">这个 eDiary 日记本里没有找到日记或文档</div>
            )}
          </div>
          <div className="import-options">
            <label className="import-field">
              <span>导入到新文件夹</span>
              <input
                className="text-input"
                value={targetName}
                maxLength={60}
                onChange={(e) => setTargetName(e.target.value)}
                placeholder="eDiary 导入"
              />
            </label>
            <label className="import-checkbox">
              <input type="checkbox" checked={asCopy} onChange={(e) => setAsCopy(e.target.checked)} />
              <span>
                已导入过的条目也导入为新副本
                <em>默认会按 eDiary 条目跳过已导入的内容，且永远不会覆盖你在拾光折里编辑过的内容。</em>
              </span>
            </label>
          </div>
          <div className="import-foot">
            <button className="btn btn-ghost" onClick={() => setStep('setup')}>
              返回
            </button>
            <div className="import-foot-right">
              <button className="btn btn-ghost" onClick={() => setStep('setup')}>
                取消
              </button>
              <button className="btn btn-primary" disabled={starting} onClick={() => void startImport()}>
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
              <div className="progress-target">目标文件夹：{job.targetFolderName || 'eDiary 导入'}</div>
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
                          ? `导入中断：${job.error || '请检查日记本状态后重试'}`
                          : '导入已中断'}
              </div>
            </div>
            <div className="progress-num">
              {job.processed} / {job.total}
            </div>
          </div>
          <div className="progress-bar">
            <div
              className="progress-fill"
              style={{ width: `${job.total ? Math.min(100, (job.processed / job.total) * 100) : 0}%` }}
            />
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
          {renderStatusActions(job)}

          <div className="progress-log">
            {job.items
              .filter((i) => i.status === 'done' || i.status === 'failed' || i.status === 'skipped')
              .slice(-8)
              .reverse()
              .map((item) => (
                <div key={item.id} className={`progress-log-row is-${item.status}`}>
                  <span className="log-icon">
                    {item.status === 'done' ? (
                      <CheckCircle2 size={14} />
                    ) : item.status === 'failed' ? (
                      <AlertTriangle size={14} />
                    ) : (
                      <Info size={14} />
                    )}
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
              <div className="progress-log-empty">正在读取第一篇内容…</div>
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
          {renderStatusActions(job)}

          <div className="report-folder-line">
            导入位置：<strong>{job.targetFolderName || 'eDiary 导入'}</strong> · {sourceLabel(job)}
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
                      {item.status === 'failed'
                        ? '失败'
                        : item.status === 'skipped'
                          ? '跳过'
                          : item.warnings.length
                            ? '部分内容已降级'
                            : '已完成'}
                    </span>
                  </div>
                  {item.error ? <div className="report-row-msg">{item.error}</div> : null}
                  {item.warnings.slice(0, 6).map((w, idx) => (
                    <div key={idx} className="report-row-warn">
                      · {w}
                    </div>
                  ))}
                  {item.warnings.length > 6 ? (
                    <div className="report-row-warn">· 还有 {item.warnings.length - 6} 条提醒…</div>
                  ) : null}
                </div>
              ))}
            {!job.items.some((i) => i.status === 'failed' || i.warnings.length > 0 || (i.status === 'skipped' && i.error)) ? (
              <div className="report-clean">
                <CheckCircle2 size={18} />
                <span>
                  {job.succeeded > 0
                    ? '所有选中的内容都已顺利导入，没有需要处理的失败项或降级提醒。'
                    : '没有导入新的内容。已存在的条目被跳过，你可以勾选「导入为新副本」再试一次。'}
                </span>
              </div>
            ) : null}
          </div>

          <div className="import-foot">
            <button className="btn btn-ghost" onClick={onClose}>
              完成并关闭
            </button>
            <div className="import-foot-right">
              {job.failed > 0 && job.provider === 'ediary' ? (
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
