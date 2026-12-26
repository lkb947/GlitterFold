import type { PMDoc } from '../../shared/types'
import { cleanDiaryDate } from '../db'
import { parseHtmlToOutline, parseMarkdownLoose, parsePlainTextToOutline } from './richTextParsers'

export interface EdiaryArticleDetail {
  id: string
  title?: string
  parent_id?: string
  is_folder?: boolean
  format?: string
  date_time?: string
  create_date_time?: string
  modify_date_time?: string
  tag_ids?: string[]
  text?: string
  attach_count?: number
  word_count?: number
  deleted?: boolean
}

export function dateKeyFromEdiaryTime(value: string | null | undefined): string | null {
  if (value == null) return null
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value).trim())
  if (!m) return null
  try {
    return cleanDiaryDate(`${m[1]}-${m[2]}-${m[3]}`)
  } catch {
    return null
  }
}

const HTML_LIKE_RE = /<(?:p|div|br|span|h[1-6]|strong|b|em|i|u|table|ul|ol|li|img)\b/i
const LOCAL_IMAGE_REF_RE =
  /!\[[^\]]*\]\((?!https?:|data:)[^)]+\)|<img\b[^>]*\bsrc\s*=\s*["'](?!https?:|data:)[^"']+["']/i

export interface ConvertEdiaryOptions {
  kind: 'diary' | 'doc'
  tagNames: string[]
  parentGroupPath: string[]
}

export interface ConvertedEdiaryArticle {
  title: string
  content: PMDoc
  warnings: string[]
  diaryDate: string | null
  diaryGroup: string | null
  tags: string[]
}

export function convertEdiaryArticle(detail: EdiaryArticleDetail, opts: ConvertEdiaryOptions): ConvertedEdiaryArticle {
  const warnings: string[] = []
  const rawText = typeof detail.text === 'string' ? detail.text : ''
  const format = String(detail.format || '').toLowerCase()
  let content: PMDoc
  if (!rawText.trim()) {
    content = parsePlainTextToOutline('').content
  } else if (format === 'markdown') {
    content = parseMarkdownLoose(rawText, { warnings }).content
  } else if (HTML_LIKE_RE.test(rawText)) {
    content = parseHtmlToOutline(rawText, { warnings }).content
  } else {
    content = parsePlainTextToOutline(rawText).content
  }
  if (LOCAL_IMAGE_REF_RE.test(rawText)) {
    warnings.push('包含 eDiary 内嵌图片：直连接口无法导出图片文件，已保留图片引用文字')
  }
  if (detail.attach_count && detail.attach_count > 0) {
    warnings.push(`包含 ${detail.attach_count} 个附件：直连导入只保留正文文字`)
  }
  const diaryDate = opts.kind === 'diary' ? dateKeyFromEdiaryTime(detail.date_time ?? detail.create_date_time) : null
  const title =
    String(detail.title ?? '').trim() || (diaryDate ?? (opts.kind === 'diary' ? '未命名日记' : '未命名文档'))
  const tags: string[] = []
  const seen = new Set<string>()
  for (const raw of opts.tagNames) {
    const tag = String(raw ?? '').trim()
    if (!tag) continue
    const key = tag.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    tags.push(tag)
  }
  const diaryGroup = opts.kind === 'diary' && opts.parentGroupPath.length ? opts.parentGroupPath.join(' / ') : null
  return { title, content, warnings, diaryDate, diaryGroup, tags }
}
