import { describe, expect, it } from 'vitest'
import type { DocumentMeta } from '../src/shared/types'
import {
  aliveDiaryDocs,
  allDiaryGroups,
  allDiaryTags,
  buildMonthGrid,
  effectiveDiaryDate,
  formatDiaryDate,
  groupDiariesByMonth,
  onThisDay,
  parseDateKey,
  todayKey,
  weekdayLabel
} from '../src/renderer/src/lib/diary'

function makeDoc(partial: Partial<DocumentMeta> & { id: string }): DocumentMeta {
  return {
    folderId: null,
    title: partial.id,
    favorite: false,
    createdAt: new Date(2026, 0, 1).getTime(),
    updatedAt: 1,
    deletedAt: null,
    trashRootId: null,
    lastOpenedAt: null,
    source: 'local',
    mubuDocId: null,
    mubuVersion: null,
    importedAt: null,
    nodeCount: 1,
    kind: 'diary',
    diaryDate: null,
    diaryGroup: null,
    tags: [],
    ediaryId: null,
    ...partial
  }
}

describe('diary lib', () => {
  it('uses local date keys instead of UTC', () => {
    expect(todayKey(new Date(2026, 11, 26, 23, 59, 59))).toBe('2026-12-26')
    expect(todayKey(new Date(2026, 0, 1, 0, 0, 1))).toBe('2026-01-01')
    expect(parseDateKey('2025-02-30')).toBeNull()
    expect(parseDateKey('2025-02-28')).not.toBeNull()
  })

  it('formats diary dates with Chinese weekday', () => {
    expect(formatDiaryDate('2026-12-26')).toBe('2026年12月26日 · 星期六')
    expect(weekdayLabel('2025-01-01')).toBe('星期三')
    expect(formatDiaryDate('not-a-date')).toBe('not-a-date')
  })

  it('falls back to createdAt when diaryDate is missing', () => {
    const created = new Date(2025, 5, 3, 12).getTime()
    expect(effectiveDiaryDate({ diaryDate: null, createdAt: created })).toBe('2025-06-03')
    expect(effectiveDiaryDate({ diaryDate: '2024-02-29', createdAt: created })).toBe('2024-02-29')
  })

  it('filters alive diary docs', () => {
    const docs = [
      makeDoc({ id: 'a', diaryDate: '2025-01-01' }),
      makeDoc({ id: 'b', diaryDate: '2025-01-02', deletedAt: 5 }),
      makeDoc({ id: 'c', diaryDate: '2025-01-03', kind: 'note' })
    ]
    expect(aliveDiaryDocs(docs).map((d) => d.id)).toEqual(['a'])
  })

  it('groups diaries by month in descending order', () => {
    const docs = [
      makeDoc({ id: 'a', diaryDate: '2025-01-01' }),
      makeDoc({ id: 'b', diaryDate: '2025-01-15' }),
      makeDoc({ id: 'c', diaryDate: '2024-12-31' }),
      makeDoc({ id: 'd', diaryDate: '2025-02-01' })
    ]
    const groups = groupDiariesByMonth(docs)
    expect(groups.map((g) => g.key)).toEqual(['2025-02', '2025-01', '2024-12'])
    expect(groups[1].entries.map((d) => d.id)).toEqual(['b', 'a'])
  })

  it('builds a Monday-first month grid with entry dots', () => {
    const docs = [makeDoc({ id: 'a', diaryDate: '2025-01-01' }), makeDoc({ id: 'b', diaryDate: '2025-01-15' })]
    const grid = buildMonthGrid(2025, 1, docs)
    expect(grid).toHaveLength(42)
    expect(grid[0].key).toBe('2024-12-30')
    const first = grid.find((c) => c.key === '2025-01-01')
    expect(first).toMatchObject({ day: 1, inMonth: true, count: 1 })
    const mid = grid.find((c) => c.key === '2025-01-15')
    expect(mid?.count).toBe(1)
    const empty = grid.find((c) => c.key === '2025-01-02')
    expect(empty?.count).toBe(0)
  })

  it('finds entries from previous years on the same month-day', () => {
    const docs = [
      makeDoc({ id: 'this-year', diaryDate: '2026-12-26' }),
      makeDoc({ id: 'last-year', diaryDate: '2025-12-26' }),
      makeDoc({ id: 'older', diaryDate: '2023-12-26' }),
      makeDoc({ id: 'other-day', diaryDate: '2025-12-25' })
    ]
    const result = onThisDay(docs, new Date(2026, 11, 26))
    expect(result.map((d) => d.id)).toEqual(['last-year', 'older'])
  })

  it('aggregates tags and diary groups', () => {
    const docs = [
      makeDoc({ id: 'a', diaryDate: '2025-01-01', tags: ['生活', '旅行'], diaryGroup: '随笔' }),
      makeDoc({ id: 'b', diaryDate: '2025-01-02', tags: ['生活'], diaryGroup: '随笔' }),
      makeDoc({ id: 'c', diaryDate: '2025-01-03', tags: [], diaryGroup: '工作/项目' })
    ]
    expect(allDiaryTags(docs)).toEqual([
      { tag: '生活', count: 2 },
      { tag: '旅行', count: 1 }
    ])
    expect(allDiaryGroups(docs)).toEqual([
      { group: '工作/项目', count: 1 },
      { group: '随笔', count: 2 }
    ])
  })
})
