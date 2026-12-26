import { useMemo, useState } from 'react'
import {
  BookOpen,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  PenLine,
  Sparkles,
  Tag,
  X
} from 'lucide-react'
import type { DocumentMeta } from '@shared/types'
import { useAppStore } from '../store'
import {
  aliveDiaryDocs,
  allDiaryGroups,
  allDiaryTags,
  buildMonthGrid,
  effectiveDiaryDate,
  formatDiaryDate,
  groupDiariesByMonth,
  onThisDay,
  todayKey,
  weekdayLabel
} from '../lib/diary'

interface DiaryViewProps {
  onOpenImport: () => void
}

const WEEK_HEADERS = ['一', '二', '三', '四', '五', '六', '日']

export function DiaryView({ onOpenImport }: DiaryViewProps) {
  const docs = useAppStore((s) => s.docs)
  const openDocument = useAppStore((s) => s.openDocument)
  const createDiary = useAppStore((s) => s.createDiary)

  const now = new Date()
  const today = todayKey(now)
  const [cursor, setCursor] = useState({ year: now.getFullYear(), month: now.getMonth() + 1 })
  const [selectedDate, setSelectedDate] = useState<string | null>(null)
  const [dateDraft, setDateDraft] = useState(today)
  const [activeTag, setActiveTag] = useState<string | null>(null)
  const [activeGroup, setActiveGroup] = useState<string | null>(null)

  const diaries = useMemo(() => aliveDiaryDocs(docs), [docs])
  const tags = useMemo(() => allDiaryTags(diaries), [diaries])
  const groups = useMemo(() => allDiaryGroups(diaries), [diaries])
  const onThisDayEntries = useMemo(() => onThisDay(diaries, new Date()), [diaries])
  const grid = useMemo(() => buildMonthGrid(cursor.year, cursor.month, diaries), [cursor.year, cursor.month, diaries])

  const filtered = useMemo(() => {
    return diaries.filter((doc) => {
      if (selectedDate && effectiveDiaryDate(doc) !== selectedDate) return false
      if (activeTag && !(doc.tags ?? []).includes(activeTag)) return false
      if (activeGroup && (doc.diaryGroup ?? '') !== activeGroup) return false
      return true
    })
  }, [diaries, selectedDate, activeTag, activeGroup])

  const grouped = useMemo(() => groupDiariesByMonth(filtered), [filtered])
  const hasFilter = Boolean(selectedDate || activeTag || activeGroup)

  const moveMonth = (delta: number) => {
    setCursor((c) => {
      const d = new Date(c.year, c.month - 1 + delta, 1)
      return { year: d.getFullYear(), month: d.getMonth() + 1 }
    })
  }

  const pickDay = (key: string) => {
    setSelectedDate((prev) => (prev === key ? null : key))
    const [y, m] = key.split('-').map(Number)
    if (y && m) setCursor({ year: y, month: m })
  }

  const clearFilters = () => {
    setSelectedDate(null)
    setActiveTag(null)
    setActiveGroup(null)
  }

  const createForDate = (date: string) => {
    if (!date) return
    void createDiary(date)
  }

  return (
    <div className="diary-view">
      <div className="diary-scroll">
        <header className="diary-head">
          <div>
            <div className="hero-kicker">
              <Sparkles size={14} />
              拾光折 · 日记
            </div>
            <h1>拾起每一缕微光</h1>
            <p className="diary-sub">按日期记录，用标签整理；过往的日子会被折叠收藏，随时都可以翻开。</p>
          </div>
          <div className="diary-head-actions">
            <button className="btn btn-primary btn-lg" onClick={() => createForDate(today)}>
              <PenLine size={17} />
              写今天的日记
            </button>
            <label className="diary-date-pick" title="选择某一天写日记">
              <CalendarDays size={16} />
              <span>选择日期</span>
              <input
                type="date"
                value={dateDraft}
                onChange={(e) => {
                  setDateDraft(e.target.value)
                  if (e.target.value) createForDate(e.target.value)
                }}
              />
            </label>
          </div>
        </header>

        <div className="diary-layout">
          <aside className="diary-side">
            <section className="diary-card calendar-card">
              <div className="calendar-head">
                <button className="icon-btn" title="上个月" onClick={() => moveMonth(-1)}>
                  <ChevronLeft size={17} />
                </button>
                <div className="calendar-title">
                  {cursor.year} 年 {cursor.month} 月
                </div>
                <button className="icon-btn" title="下个月" onClick={() => moveMonth(1)}>
                  <ChevronRight size={17} />
                </button>
              </div>
              <div className="calendar-weekdays">
                {WEEK_HEADERS.map((w) => (
                  <span key={w}>{w}</span>
                ))}
              </div>
              <div className="calendar-grid">
                {grid.map((cell) => (
                  <button
                    key={cell.key}
                    className={`calendar-day ${cell.inMonth ? '' : 'is-outside'} ${cell.key === today ? 'is-today' : ''} ${cell.key === selectedDate ? 'is-selected' : ''} ${cell.count ? 'has-entries' : ''}`}
                    title={cell.count ? `${cell.key} · ${cell.count} 篇日记` : cell.key}
                    onClick={() => pickDay(cell.key)}
                  >
                    <span>{cell.day}</span>
                    {cell.count ? <i className="calendar-dot" /> : null}
                  </button>
                ))}
              </div>
              <div className="calendar-foot">
                <button
                  className="btn btn-ghost btn-small"
                  onClick={() => {
                    setSelectedDate(null)
                    setCursor({ year: now.getFullYear(), month: now.getMonth() + 1 })
                    setDateDraft(today)
                  }}
                >
                  回到本月
                </button>
                {selectedDate ? (
                  <button className="btn btn-soft btn-small" onClick={() => createForDate(selectedDate)}>
                    <PenLine size={13} />
                    为这一天写日记
                  </button>
                ) : null}
              </div>
            </section>

            {tags.length ? (
              <section className="diary-card">
                <div className="diary-card-title">
                  <Tag size={14} />
                  标签
                </div>
                <div className="diary-filter-list">
                  <button className={`diary-filter-chip ${activeTag == null ? 'is-active' : ''}`} onClick={() => setActiveTag(null)}>
                    全部
                  </button>
                  {tags.map((t) => (
                    <button
                      key={t.tag}
                      className={`diary-filter-chip ${activeTag === t.tag ? 'is-active' : ''}`}
                      onClick={() => setActiveTag((prev) => (prev === t.tag ? null : t.tag))}
                    >
                      {t.tag}
                      <em>{t.count}</em>
                    </button>
                  ))}
                </div>
              </section>
            ) : null}

            {groups.length ? (
              <section className="diary-card">
                <div className="diary-card-title">
                  <BookOpen size={14} />
                  分组
                </div>
                <div className="diary-filter-list">
                  {groups.map((g) => (
                    <button
                      key={g.group}
                      className={`diary-filter-chip ${activeGroup === g.group ? 'is-active' : ''}`}
                      onClick={() => setActiveGroup((prev) => (prev === g.group ? null : g.group))}
                    >
                      {g.group}
                      <em>{g.count}</em>
                    </button>
                  ))}
                </div>
              </section>
            ) : null}

            <section className="diary-card">
              <div className="diary-card-title">
                <Clock size={14} />
                历史上的今天
              </div>
              {onThisDayEntries.length ? (
                <div className="onthisday-list">
                  {onThisDayEntries.slice(0, 6).map((doc) => (
                    <button key={doc.id} className="onthisday-item" onClick={() => void openDocument(doc.id)}>
                      <span className="onthisday-year">{doc.diaryDate?.slice(0, 4)}</span>
                      <span className="onthisday-title">{doc.title}</span>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="diary-empty-hint">往年今天还没有留下记录。</div>
              )}
            </section>
          </aside>

          <section className="diary-main">
            {hasFilter ? (
              <div className="diary-filter-bar">
                <span>
                  {selectedDate ? `日期：${selectedDate}` : null}
                  {selectedDate && (activeTag || activeGroup) ? ' · ' : ''}
                  {activeTag ? `标签：${activeTag}` : null}
                  {activeTag && activeGroup ? ' · ' : ''}
                  {activeGroup ? `分组：${activeGroup}` : null}
                  {` · 共 ${filtered.length} 篇`}
                </span>
                <button className="btn btn-ghost btn-small" onClick={clearFilters}>
                  <X size={13} />
                  清除筛选
                </button>
              </div>
            ) : null}

            {diaries.length === 0 ? (
              <div className="diary-empty">
                <div className="diary-empty-icon">
                  <BookOpen size={26} />
                </div>
                <h2>还没有日记</h2>
                <p>写下今天的第一缕微光，或把 eDiary 里珍藏的旧日记导入进来。</p>
                <div className="diary-empty-actions">
                  <button className="btn btn-primary" onClick={() => createForDate(today)}>
                    <PenLine size={16} />
                    写今天的日记
                  </button>
                  <button className="btn btn-soft" onClick={onOpenImport}>
                    <Download size={16} />
                    从 eDiary 导入
                  </button>
                </div>
              </div>
            ) : grouped.length === 0 ? (
              <div className="diary-empty">
                <h2>没有符合条件的日记</h2>
                <p>换个日期或标签看看，或清除筛选查看全部。</p>
                <button className="btn btn-soft" onClick={clearFilters}>
                  清除筛选
                </button>
              </div>
            ) : (
              grouped.map((group) => (
                <div key={group.key} className="timeline-month">
                  <div className="timeline-head">
                    <h2>
                      {group.year} 年 {group.month} 月
                    </h2>
                    <span>{group.entries.length} 篇</span>
                  </div>
                  <div className="timeline-list">
                    {group.entries.map((doc) => (
                      <DiaryCard key={doc.id} doc={doc} onOpen={() => void openDocument(doc.id)} />
                    ))}
                  </div>
                </div>
              ))
            )}
          </section>
        </div>
      </div>
    </div>
  )
}

function DiaryCard({ doc, onOpen }: { doc: DocumentMeta; onOpen: () => void }) {
  const date = effectiveDiaryDate(doc)
  return (
    <button className="diary-entry" onClick={onOpen}>
      <div className="diary-entry-date">
        <span className="diary-entry-day">{date ? Number(date.slice(8, 10)) : '·'}</span>
        <span className="diary-entry-weekday">{date ? weekdayLabel(date) : ''}</span>
      </div>
      <div className="diary-entry-body">
        <div className="diary-entry-title">{doc.title || '未命名日记'}</div>
        <div className="diary-entry-meta">
          <span>{formatDiaryDate(date)}</span>
          {doc.source === 'ediary' ? <span className="source-chip">来自 eDiary</span> : null}
          {doc.diaryGroup ? <span className="diary-group-chip">{doc.diaryGroup}</span> : null}
          {doc.tags.map((tag) => (
            <span key={tag} className="tag-chip is-static">
              {tag}
            </span>
          ))}
        </div>
      </div>
      <span className="diary-entry-count">{doc.nodeCount} 个节点</span>
    </button>
  )
}
