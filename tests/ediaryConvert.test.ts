import { describe, expect, it } from 'vitest'
import {
  convertEdiaryArticle,
  dateKeyFromEdiaryTime
} from '../src/main/importers/ediaryConvert'
import { cleanTitleText, parseNameDate, stripLeadingOutlineTitle } from '../src/main/importers/richTextParsers'

describe('ediaryConvert', () => {
  it('extracts local date from eDiary ISO timestamps', () => {
    expect(dateKeyFromEdiaryTime('2025-01-01T20:30:00.000+08:00')).toBe('2025-01-01')
    expect(dateKeyFromEdiaryTime('2026-12-26T00:05:00+08:00')).toBe('2026-12-26')
    expect(dateKeyFromEdiaryTime('not a date')).toBeNull()
    expect(dateKeyFromEdiaryTime(null)).toBeNull()
    expect(dateKeyFromEdiaryTime('2025-02-30T10:00:00+08:00')).toBeNull()
  })

  it('converts a markdown diary with tags, group and warnings', () => {
    const result = convertEdiaryArticle(
      {
        id: 'd1',
        title: '新年计划',
        format: 'markdown',
        date_time: '2025-01-01T20:30:00.000+08:00',
        tag_ids: ['t1'],
        attach_count: 2,
        text: '# 新年\n\n- 读 10 本书\n- [x] 早睡\n\n> 微光\n\n```js\nconsole.log(1)\n```\n\n| 计划 | 进度 |\n|---|---|\n| 读书 | 20% |\n\n![图](img1.png)'
      },
      { kind: 'diary', tagNames: ['生活', '生活', ' '], parentGroupPath: ['工作', '项目'] }
    )
    expect(result.title).toBe('新年计划')
    expect(result.diaryDate).toBe('2025-01-01')
    expect(result.diaryGroup).toBe('工作 / 项目')
    expect(result.tags).toEqual(['生活'])
    expect(result.warnings.some((w) => w.includes('内嵌图片'))).toBe(true)
    expect(result.warnings.some((w) => w.includes('2 个附件'))).toBe(true)
    const nodes = result.content.content ?? []
    expect(nodes.length).toBeGreaterThanOrEqual(5)
    expect(nodes[0].attrs?.kind).toBe('text')
    const listItem = nodes.find((n) => n.attrs?.kind === 'text' && (n.attrs?.checked === true || n.attrs?.checked === false))
    expect(listItem?.attrs?.checked).toBe(true)
    expect(nodes.some((n) => n.attrs?.kind === 'quote')).toBe(true)
    const codeNode = nodes.find((n) => n.attrs?.kind === 'code')
    expect(codeNode?.content?.[0]?.attrs?.language).toBe('js')
    expect(nodes.some((n) => n.attrs?.kind === 'table')).toBe(true)
  })

  it('converts general plain text and html-like content', () => {
    const plain = convertEdiaryArticle(
      { id: 'd2', title: '', format: 'general', text: '第一行\n第二行' },
      { kind: 'diary', tagNames: [], parentGroupPath: [] }
    )
    expect(plain.title).toBe('未命名日记')
    expect(plain.diaryDate).toBeNull()
    expect(plain.diaryGroup).toBeNull()
    expect((plain.content.content ?? []).length).toBe(2)

    const html = convertEdiaryArticle(
      { id: 'd3', title: '网页', format: 'general', text: '<p>你好 <strong>世界</strong></p>' },
      { kind: 'doc', tagNames: [], parentGroupPath: ['资料'] }
    )
    expect(html.diaryDate).toBeNull()
    expect(html.diaryGroup).toBeNull()
    const first = html.content.content?.[0]
    expect(first?.attrs?.kind).toBe('text')
    const inline = first?.content?.[0]?.content ?? []
    expect(inline.some((n) => n.marks?.some((m) => m.type === 'bold') && n.text === '世界')).toBe(true)
  })

  it('parses dates and titles from filenames and headings', () => {
    expect(parseNameDate('2025-01-01 新年计划')).toEqual({ date: '2025-01-01', title: '新年计划' })
    expect(parseNameDate('2025.2.3')).toEqual({ date: '2025-02-03', title: '' })
    expect(parseNameDate('2024年5月1日 旅行')).toEqual({ date: '2024-05-01', title: '旅行' })
    expect(parseNameDate('20250102-周报')).toEqual({ date: '2025-01-02', title: '周报' })
    expect(parseNameDate('普通标题')).toEqual({ date: null, title: '普通标题' })
    expect(parseNameDate('2025-02-30 无效日期')).toEqual({ date: null, title: '2025-02-30 无效日期' })
    expect(cleanTitleText('（年度总结）')).toBe('年度总结')
  })

  it('strips a duplicated leading heading node', () => {
    const converted = convertEdiaryArticle(
      { id: 'd4', title: '新年计划', format: 'markdown', text: '# 新年计划\n\n正文内容' },
      { kind: 'doc', tagNames: [], parentGroupPath: [] }
    )
    const stripped = stripLeadingOutlineTitle(converted.content, ['新年计划'])
    expect((stripped.content ?? []).length).toBe(1)
  })
})
