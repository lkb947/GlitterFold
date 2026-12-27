import { useMemo } from 'react'
import {
  ArrowRight,
  BookOpen,
  CalendarDays,
  Clock,
  Download,
  FilePlus2,
  FileText,
  Folder,
  ListTree,
  Merge,
  PenLine,
  Search,
  ShieldCheck,
  Sparkles,
  Star,
  Waypoints
} from 'lucide-react'
import { errorMessage, useAppStore } from '../store'
import { folderPath, formatTime, visibleDocs, visibleFolders } from '../lib/tree'
import { aliveDiaryDocs, effectiveDiaryDate, formatDiaryDate, todayKey } from '../lib/diary'
import { isMobilePlatform } from '../platform'

interface DashboardProps {
  onOpenImport: () => void
  onOpenSearch: () => void
  onOpenMerge: () => void
}

export function Dashboard({ onOpenImport, onOpenSearch, onOpenMerge }: DashboardProps) {
  const mobile = isMobilePlatform()
  const docs = useAppStore((s) => s.docs)
  const folders = useAppStore((s) => s.folders)
  const openDocument = useAppStore((s) => s.openDocument)
  const refreshMeta = useAppStore((s) => s.refreshMeta)
  const flushSave = useAppStore((s) => s.flushSave)
  const createDiary = useAppStore((s) => s.createDiary)
  const showDiary = useAppStore((s) => s.showDiary)
  const toast = useAppStore((s) => s.toast)

  const alive = useMemo(() => visibleDocs(docs), [docs])
  const notes = useMemo(() => alive.filter((d) => d.kind !== 'diary'), [alive])
  const diaries = useMemo(() => aliveDiaryDocs(docs), [docs])
  const recent = useMemo(
    () =>
      [...alive]
        .sort((a, b) => (b.lastOpenedAt ?? b.updatedAt) - (a.lastOpenedAt ?? a.updatedAt))
        .slice(0, 6),
    [alive]
  )
  const favorites = useMemo(() => alive.filter((d) => d.favorite).slice(0, 4), [alive])
  const folderCount = useMemo(() => visibleFolders(folders).length, [folders])
  const mubuCount = useMemo(() => alive.filter((d) => d.source === 'mubu').length, [alive])
  const ediaryCount = useMemo(() => alive.filter((d) => d.source === 'ediary').length, [alive])
  const today = todayKey()
  const todayDiary = useMemo(
    () =>
      diaries
        .filter((d) => effectiveDiaryDate(d) === today)
        .sort((a, b) => b.updatedAt - a.updatedAt)[0] ?? null,
    [diaries, today]
  )

  const createDoc = async () => {
    try {
      await flushSave()
      const doc = await window.glitterfold.workspace.createDocument(null, '未命名文档')
      await refreshMeta()
      await openDocument(doc.id)
    } catch (err) {
      toast(`新建文档失败：${errorMessage(err)}`, 'error')
    }
  }

  return (
    <div className="dashboard">
      <div className="dashboard-scroll">
        <section className="hero">
          <div className="hero-kicker">
            <Sparkles size={14} />
            本地优先的大纲笔记 · 日记
          </div>
          <h1>拾起每缕微光，折成清晰脉络。</h1>
          <p className="hero-sub">
            {mobile
              ? '用幕布式大纲整理思路，用日记留住时光，也能随时切换思维导图。所有内容只保存在这台手机上，离线也能用。'
              : '用幕布式大纲整理思路，用日记留住时光，也能随时切换思维导图。所有内容只保存在这台电脑上，离线也能用。'}
          </p>
          <div className="hero-actions">
            <button className="btn btn-primary btn-lg" onClick={() => void createDoc()}>
              <FilePlus2 size={17} />
              新建文档
            </button>
            <button className="btn btn-soft btn-lg" onClick={() => void createDiary()}>
              <PenLine size={17} />
              写今天的日记
            </button>
            <button className="btn btn-soft btn-lg" onClick={onOpenImport}>
              <Download size={17} />
              {mobile ? '导入 / 恢复备份' : '导入幕布 / eDiary'}
            </button>
            <button className="btn btn-ghost btn-lg" onClick={onOpenSearch}>
              <Search size={17} />
              搜索内容
            </button>
          </div>
          <div className="hero-stats">
            <div className="stat">
              <span className="stat-num">{notes.length}</span>
              <span className="stat-label">篇文档</span>
            </div>
            <div className="stat">
              <span className="stat-num">{diaries.length}</span>
              <span className="stat-label">篇日记</span>
            </div>
            <div className="stat">
              <span className="stat-num">{folderCount}</span>
              <span className="stat-label">个文件夹</span>
            </div>
            <div className="stat">
              <span className="stat-num">{mubuCount}</span>
              <span className="stat-label">篇来自幕布</span>
            </div>
            <div className="stat">
              <span className="stat-num">{ediaryCount}</span>
              <span className="stat-label">篇来自 eDiary</span>
            </div>
            <div className="stat stat-local">
              <ShieldCheck size={15} />
              <span className="stat-label">仅本机存储</span>
            </div>
          </div>
        </section>

        {alive.length === 0 ? (
          <section className="onboarding-grid">
            <div className="onboard-card onboard-primary">
              <div className="onboard-icon">
                <Download size={22} />
              </div>
              <h3>{mobile ? '从备份或文件开始' : '把幕布与 eDiary 的旧时光搬过来'}</h3>
              <p>
                {mobile
                  ? '在电脑端「备份与设置 → 立即备份」导出完整备份，发送到手机后在这里恢复，文件夹、日记、标签与图片都会一并迁入；也可以直接导入 Markdown / OPML 文件。'
                  : '从幕布读取文件夹和大纲，或导入 eDiary 导出的日记与文档、直连 .edf 日记本；层级、备注、日期与标签都尽量保留。登录在幕布官方页面由你本人完成，拾光折不保存密码，也不把数据上传到任何服务器。'}
              </p>
              <button className="btn btn-primary" onClick={onOpenImport}>
                {mobile ? '恢复备份 / 导入文件' : '开始导入'}
                <ArrowRight size={16} />
              </button>
              <div className="onboard-note">
                {mobile
                  ? '支持恢复拾光折备份（.zip）与导入 Markdown / OPML 文件'
                  : '幕布支持账号读取与 OPML / Markdown；eDiary 支持 Markdown / HTML / TXT / RTF 与 4.4.4+ 直连'}
              </div>
            </div>
            <div className="onboard-card">
              <div className="onboard-icon">
                <BookOpen size={22} />
              </div>
              <h3>写日记，留住每一缕微光</h3>
              <p>
                按日期记录今天，用标签整理，在日历与时光轴里回看过往；「历史上的今天」会提醒你去年的此刻。
              </p>
              <button className="btn btn-soft" onClick={() => void createDiary()}>
                写今天的日记
              </button>
            </div>
            <div className="onboard-card">
              <div className="onboard-icon">
                <ListTree size={22} />
              </div>
              <h3>像幕布一样写大纲</h3>
              <p>
                {mobile
                  ? '支持折叠、待办、备注、图片、代码块、表格与 Markdown 快捷输入；编辑时底部操作条可缩进、提升、新建节点。'
                  : 'Enter 新建、Tab 缩进、Shift+Tab 提升、Alt+↑↓ 移动；支持折叠、拖拽、待办、备注、图片、代码块、表格与 Markdown 快捷输入。'}
              </p>
              <button className="btn btn-soft" onClick={() => void createDoc()}>
                新建一篇试试
              </button>
            </div>
            <div className="onboard-card">
              <div className="onboard-icon">
                <Waypoints size={22} />
              </div>
              <h3>一键切换思维导图</h3>
              <p>同一份内容实时生成左右导图或向右逻辑图，可折叠节点、缩放画布，也可导出为 PNG / SVG 分享或归档。</p>
              <button className="btn btn-soft" onClick={() => void createDoc()}>
                写点内容看看
              </button>
            </div>
          </section>
        ) : (
          <>
            <section className="dash-section">
              <div className="today-card">
                <div className="today-card-left">
                  <div className="today-date">{formatDiaryDate(today)}</div>
                  <div className="today-title">{todayDiary ? todayDiary.title : '今天还没有写日记'}</div>
                  <div className="today-sub">
                    {todayDiary ? '翻开今天写下的微光，或者再续一段。' : '记下此刻，留住今天的一缕微光。'}
                  </div>
                </div>
                <div className="today-card-actions">
                  {todayDiary ? (
                    <button className="btn btn-primary" onClick={() => void openDocument(todayDiary.id)}>
                      <BookOpen size={16} />
                      继续写今天的日记
                    </button>
                  ) : (
                    <button className="btn btn-primary" onClick={() => void createDiary()}>
                      <PenLine size={16} />
                      写今天的日记
                    </button>
                  )}
                  <button className="btn btn-ghost" onClick={() => void showDiary()}>
                    <CalendarDays size={16} />
                    日记时光轴
                  </button>
                </div>
              </div>
            </section>

            <section className="dash-section">
              <div className="dash-section-head">
                <h2>
                  <Clock size={16} />
                  最近
                </h2>
                <div className="dash-head-tools">
                  <span>{recent.length} 篇</span>
                  <button className="btn btn-ghost btn-small" onClick={onOpenMerge}>
                    <Merge size={14} />
                    合并笔记
                  </button>
                </div>
              </div>
              <div className="doc-cards">
                {recent.map((doc) => {
                  const isDiary = doc.kind === 'diary'
                  const path = folderPath(folders, doc.folderId)
                  return (
                    <button key={doc.id} className={`doc-card ${isDiary ? 'is-diary-card' : ''}`} onClick={() => void openDocument(doc.id)}>
                      <div className="doc-card-top">
                        {isDiary ? <BookOpen size={17} className="doc-card-icon" /> : <FileText size={17} className="doc-card-icon" />}
                        {doc.favorite ? <Star size={13} className="doc-card-star" fill="currentColor" /> : null}
                      </div>
                      <div className="doc-card-title">{doc.title}</div>
                      <div className="doc-card-meta">
                        {isDiary ? (
                          <span>{formatDiaryDate(effectiveDiaryDate(doc))}</span>
                        ) : (
                          <>
                            <span>{doc.nodeCount} 个节点</span>
                            <span>·</span>
                            <span>{formatTime(doc.updatedAt)}</span>
                          </>
                        )}
                      </div>
                      <div className="doc-card-foot">
                        <span className="doc-card-folder">
                          {isDiary ? <BookOpen size={12} /> : <Folder size={12} />}
                          {isDiary ? '日记' : path.length ? path[path.length - 1].name : '我的文档'}
                        </span>
                        {doc.source === 'mubu' ? <span className="source-chip">来自幕布</span> : null}
                        {doc.source === 'ediary' ? <span className="source-chip">来自 eDiary</span> : null}
                      </div>
                    </button>
                  )
                })}
              </div>
            </section>

            {favorites.length ? (
              <section className="dash-section">
                <div className="dash-section-head">
                  <h2>
                    <Star size={16} />
                    收藏
                  </h2>
                </div>
                <div className="fav-strip">
                  {favorites.map((doc) => (
                    <button key={doc.id} className="fav-chip" onClick={() => void openDocument(doc.id)}>
                      <Star size={13} fill="currentColor" />
                      <span>{doc.title}</span>
                    </button>
                  ))}
                </div>
              </section>
            ) : null}

            {!mobile ? (
            <section className="dash-tips">
              <div className="tip-item">
                <kbd>Enter</kbd>
                <span>新建同级节点，空节点按 Enter 新建子节点</span>
              </div>
              <div className="tip-item">
                <kbd>Tab</kbd>
                <span>缩进为上一节点的子节点</span>
              </div>
              <div className="tip-item">
                <kbd>Ctrl K</kbd>
                <span>随时搜索标题、正文、备注和代码块</span>
              </div>
              <div className="tip-item">
                <kbd>日记</kbd>
                <span>侧栏「写今天的日记」随时记录，日历里点选日期也能补写</span>
              </div>
            </section>
            ) : null}
          </>
        )}
      </div>
    </div>
  )
}
