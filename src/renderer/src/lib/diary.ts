import type { DocumentMeta } from '@shared/types'

const WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六']

export function todayKey(date: Date = new Date()): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function parseDateKey(key: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key)
  if (!m) return null
  const year = Number(m[1])
  const month = Number(m[2])
  const day = Number(m[3])
  const d = new Date(year, month - 1, day)
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) return null
  return d
}

export function isValidDateKey(value: unknown): value is string {
  return typeof value === 'string' && parseDateKey(value) !== null
}

export function effectiveDiaryDate(doc: Pick<DocumentMeta, 'diaryDate' | 'createdAt'>): string {
  return doc.diaryDate && isValidDateKey(doc.diaryDate) ? doc.diaryDate : todayKey(new Date(doc.createdAt))
}

export function weekdayLabel(dateKey: string): string {
  const d = parseDateKey(dateKey)
  return d ? WEEKDAYS[d.getDay()] : ''
}

export function formatDiaryDate(dateKey: string): string {
  const d = parseDateKey(dateKey)
  if (!d) return dateKey
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 · ${WEEKDAYS[d.getDay()]}`
}

export function aliveDiaryDocs(docs: DocumentMeta[]): DocumentMeta[] {
  return docs.filter((d) => d.deletedAt == null && d.kind === 'diary')
}

export function sortDiaries(docs: DocumentMeta[]): DocumentMeta[] {
  return [...docs].sort((a, b) => {
    const da = effectiveDiaryDate(a)
    const db = effectiveDiaryDate(b)
    return db.localeCompare(da) || b.updatedAt - a.updatedAt
  })
}

export interface DiaryMonthGroup {
  key: string
  year: number
  month: number
  entries: DocumentMeta[]
}

export function groupDiariesByMonth(docs: DocumentMeta[]): DiaryMonthGroup[] {
  const map = new Map<string, DiaryMonthGroup>()
  for (const doc of sortDiaries(docs)) {
    const date = effectiveDiaryDate(doc)
    const key = date.slice(0, 7)
    let group = map.get(key)
    if (!group) {
      group = { key, year: Number(date.slice(0, 4)), month: Number(date.slice(5, 7)), entries: [] }
      map.set(key, group)
    }
    group.entries.push(doc)
  }
  return [...map.values()].sort((a, b) => b.key.localeCompare(a.key))
}

export interface CalendarCell {
  key: string
  day: number
  inMonth: boolean
  count: number
}

export function countByDate(docs: DocumentMeta[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const doc of docs) {
    const key = effectiveDiaryDate(doc)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return counts
}

export function buildMonthGrid(year: number, month: number, docs: DocumentMeta[]): CalendarCell[] {
  const counts = countByDate(docs)
  const first = new Date(year, month - 1, 1)
  const offset = (first.getDay() + 6) % 7
  const start = new Date(year, month - 1, 1 - offset)
  const cells: CalendarCell[] = []
  for (let i = 0; i < 42; i += 1) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)
    const key = todayKey(d)
    cells.push({
      key,
      day: d.getDate(),
      inMonth: d.getFullYear() === year && d.getMonth() === month - 1,
      count: counts.get(key) ?? 0
    })
  }
  return cells
}

export interface TagCount {
  tag: string
  count: number
}

export function allDiaryTags(docs: DocumentMeta[]): TagCount[] {
  const counts = new Map<string, number>()
  for (const doc of docs) {
    for (const tag of doc.tags ?? []) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1)
    }
  }
  return [...counts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'zh-CN'))
}

export function allDiaryGroups(docs: DocumentMeta[]): { group: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const doc of docs) {
    const group = doc.diaryGroup?.trim()
    if (!group) continue
    counts.set(group, (counts.get(group) ?? 0) + 1)
  }
  return [...counts.entries()]
    .map(([group, count]) => ({ group, count }))
    .sort((a, b) => a.group.localeCompare(b.group, 'zh-CN'))
}

export function onThisDay(docs: DocumentMeta[], today: Date = new Date()): DocumentMeta[] {
  const mmdd = todayKey(today).slice(5)
  const year = today.getFullYear()
  return sortDiaries(docs).filter((d) => {
    const date = effectiveDiaryDate(d)
    return date.slice(5) === mmdd && Number(date.slice(0, 4)) < year
  })
}
