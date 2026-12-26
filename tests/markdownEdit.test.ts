import { describe, expect, it } from 'vitest'
import { contentToEditableMarkdown } from '../src/main/exporters'
import { markdownToEditableContent } from '../src/main/markdownEdit'
import {
  makeCodeOutline,
  makeImageOutline,
  makeQuoteOutline,
  makeTableOutline,
  makeTextOutline,
  tableFromStrings
} from '../src/shared/outline'
import type { PMNode } from '../src/shared/types'

function kindOf(node: PMNode | undefined): string {
  return String(node?.attrs?.kind || '')
}

describe('markdownEdit', () => {
  it('round-trips code blocks, notes, images, tables, quotes and todos', () => {
    const code = makeCodeOutline('const a: number = 1\nconsole.log("hi")', 'typescript')
    const quote = makeQuoteOutline('引用内容')
    const table = makeTableOutline(tableFromStrings([['A', 'B'], ['1', '2']], true))
    const todo = makeTextOutline('待办事项', { checked: false })
    const done = makeTextOutline('已完成', { checked: true })
    const assetImg = makeImageOutline({ assetId: 'a_abc123', alt: '示意图', caption: '示意图' })
    const remoteImg = makeImageOutline({ src: 'https://example.com/x.png', alt: '外链', caption: '外链' })
    const nested = makeTextOutline('父节点', { note: '第一行备注\n第二行备注' }, [
      makeTextOutline('子节点', {}, [code]),
      todo
    ])
    const content = {
      type: 'doc',
      content: [makeTextOutline('普通段落'), todo, done, quote, code, table, assetImg, remoteImg, nested]
    } as any

    const md = contentToEditableMarkdown(content)
    expect(md).toContain('- ```typescript')
    expect(md).toContain('> [!NOTE]')
    expect(md).toContain('asset://local/a_abc123')
    expect(md.startsWith('# ')).toBe(false)

    const back = markdownToEditableContent(md)
    const nodes = back.content.content ?? []
    expect(nodes.map(kindOf)).toEqual(['text', 'text', 'text', 'quote', 'code', 'table', 'image', 'image', 'text'])
    expect(JSON.stringify(nodes[3])).toContain('引用内容')

    const parsedCode = nodes[4]
    expect(parsedCode.content?.[0]?.attrs?.language).toBe('typescript')
    expect(parsedCode.content?.[0]?.content?.[0]?.text).toBe('const a: number = 1\nconsole.log("hi")')

    expect(JSON.stringify(nodes[5])).toContain('A')
    expect(nodes[5].attrs?.kind).toBe('table')

    const asset = nodes[6]
    expect(asset.content?.[0]?.attrs?.assetId).toBe('a_abc123')
    expect(asset.content?.[0]?.attrs?.src).toBeNull()
    const remote = nodes[7]
    expect(remote.content?.[0]?.attrs?.src).toBe('https://example.com/x.png')
    expect(remote.content?.[0]?.attrs?.assetId ?? null).toBeNull()

    const parent = nodes[8]
    expect(parent.attrs?.note).toBe('第一行备注\n第二行备注')
    const children = (parent.content ?? []).slice(1)
    expect(children.length).toBe(2)
    expect(JSON.stringify(children[0])).toContain('子节点')
    expect(JSON.stringify(children[0])).toContain('"kind":"code"')
    expect(children[1].attrs?.checked).toBe(false)
  })

  it('parses handwritten markdown with headings, inline marks, code, tables and note callouts', () => {
    const md = `# 标题

普通 **加粗** 与 \`行内\`。

- [ ] 待办事项
- [x] 已完成事项

\`\`\`js
const x = 1
\`\`\`

| 列1 | 列2 |
| --- | --- |
| a | b |

> 引用段落

- 带备注的节点
  > [!NOTE]
  > 备注说明
`
    const back = markdownToEditableContent(md)
    const json = JSON.stringify(back.content)
    expect(json).toContain('标题')
    expect(json).toContain('bold')
    expect(back.content.content?.some((n) => n.attrs?.kind === 'code' && n.content?.[0]?.attrs?.language === 'js')).toBe(
      true
    )
    expect(back.content.content?.some((n) => n.attrs?.kind === 'table')).toBe(true)
    expect(back.content.content?.some((n) => n.attrs?.kind === 'quote')).toBe(true)
    const noted = (back.content.content ?? []).find((n) => String(n.attrs?.note || '').includes('备注说明'))
    expect(noted).toBeTruthy()
    expect(String(noted?.attrs?.note)).toBe('备注说明')
  })
})
