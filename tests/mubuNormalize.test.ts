import { describe, expect, it } from 'vitest'
import {
  normalizeMubuDocument,
  localizeDocumentImages,
  resolveMubuResourceUrl
} from '../src/main/importers/mubuNormalize'
import {
  bodyPlainText,
  buildMindMapData,
  findNodeById,
  getOutlineBody,
  getOutlineChildren,
  nodeLabel,
  plainTextFromInline,
  walkOutlineTree
} from '../src/shared/outline'
import type { PMNode } from '../src/shared/types'

function richText(node: PMNode): string {
  return plainTextFromInline(getOutlineBody(node)?.content)
}

describe('normalizeMubuDocument', () => {
  it('保留分段富文本样式、备注、待办和层级', () => {
    const result = normalizeMubuDocument({
      name: '周计划',
      definition: {
        nodes: [
          {
            id: 'root',
            text: '周计划',
            children: [
              {
                id: 'n1',
                text: [
                  { type: 1, text: '完成', style: {} },
                  { type: 1, text: '重点', style: { bold: true, italic: true, color: '#c92a2a' } },
                  { type: 1, text: '事项', style: { underline: true, strikethrough: true, background: '#fff3a3' } }
                ],
                note: '<span>这是备注</span><br><span>第二行</span>',
                taskStatus: 2,
                children: [
                  { id: 'n1-1', text: '<span class="bold">子节点</span> <a href="https://example.com">链接</a>' },
                  { id: 'n1-2', text: '普通子节点' }
                ]
              },
              { id: 'n2', text: '第二项' }
            ]
          }
        ]
      }
    })
    expect(result.title).toBe('周计划')
    expect(result.warnings).toEqual([])
    const roots = result.content.content ?? []
    expect(roots).toHaveLength(2)
    const first = roots[0]
    expect(richText(first)).toBe('完成重点事项')
    expect(first.attrs?.checked).toBe(true)
    expect(first.attrs?.note).toBe('这是备注\n第二行')
    const inline = getOutlineBody(first)?.content ?? []
    const boldSeg = inline.find((n) => n.text === '重点')
    expect(boldSeg?.marks?.map((m) => m.type).sort()).toEqual(['bold', 'italic', 'textStyle'])
    const styled = inline.find((n) => n.text === '事项')
    expect(styled?.marks?.map((m) => m.type).sort()).toEqual(['highlight', 'strike', 'underline'])
    const children = getOutlineChildren(first)
    expect(children).toHaveLength(2)
    expect(nodeLabel(children[0])).toBe('子节点 链接')
    const linkNode = getOutlineBody(children[0])?.content?.find((n) => n.marks?.some((m) => m.type === 'link'))
    expect(linkNode?.marks?.find((m) => m.type === 'link')?.attrs?.href).toBe('https://example.com')
  })

  it('识别 HTML 中的图片、表格、代码块，并跳过空节点', () => {
    const result = normalizeMubuDocument({
      name: '富内容',
      definition: {
        nodes: [
          { id: 'root', text: '富内容', children: [
            { id: 'img', text: '<div><img src="/v3/api/document/image?key=abc" alt="示意图"></div>' },
            { id: 'table', text: '<table><tr><th>名称</th><th>数量</th></tr><tr><td>苹果</td><td>3</td></tr></table>' },
            { id: 'code', text: '<pre><code class="language-js">const a = 1\nconsole.log(a)</code></pre>' },
            { id: 'empty', text: '' }
          ] }
        ]
      }
    })
    const nodes = result.content.content ?? []
    expect(nodes).toHaveLength(3)
    const [img, table, code] = nodes
    const imgBody = getOutlineBody(img)
    expect(img.attrs?.kind).toBe('image')
    expect(imgBody?.type).toBe('imageBlock')
    expect(String(imgBody?.attrs?.src)).toContain('api2.mubu.com')
    const tableBody = getOutlineBody(table)
    expect(table.attrs?.kind).toBe('table')
    expect(tableBody?.type).toBe('table')
    const rows = tableBody?.content ?? []
    expect(rows).toHaveLength(2)
    expect(rows[0].content?.[0].type).toBe('tableHeader')
    expect(plainTextFromInline(rows[1].content?.[0].content?.[0].content)).toBe('苹果')
    const codeBody = getOutlineBody(code)
    expect(code.attrs?.kind).toBe('code')
    expect(codeBody?.attrs?.language).toBe('js')
    expect(bodyPlainText(code)).toBe('const a = 1\nconsole.log(a)')
  })

  it('处理显式图片/代码/表格节点与行内图片', () => {
    const result = normalizeMubuDocument({
      name: '节点类型',
      definition: {
        nodes: [
          { id: 'root', text: '节点类型', children: [
            { id: 'i1', type: 'image', image: { url: 'https://cdn.example.com/a.png', alt: '封面', width: 100, height: 50 } },
            { id: 'c1', type: 'code', code: 'print("hi")', language: 'python' },
            { id: 't1', type: 'table', table: { rows: [[{ text: '列A' }, { text: '列B' }], [{ text: '1' }, { text: '2' }]] } },
            { id: 'mix', text: '带图文字 <img src="https://cdn.example.com/b.png">' }
          ] }
        ]
      }
    })
    const nodes = result.content.content ?? []
    expect(nodes).toHaveLength(4)
    expect(nodes[0].attrs?.kind).toBe('image')
    expect(nodes[0].content?.[0].attrs?.caption).toBe('封面')
    expect(nodes[1].attrs?.kind).toBe('code')
    expect(nodes[1].content?.[0].attrs?.language).toBe('python')
    expect(nodes[2].attrs?.kind).toBe('table')
    const mix = nodes[3]
    expect(nodeLabel(mix)).toBe('带图文字')
    const imageChild = getOutlineChildren(mix)[0]
    expect(imageChild.attrs?.kind).toBe('image')
    expect(imageChild.content?.[0].attrs?.src).toBe('https://cdn.example.com/b.png')
  })

  it('没有同名根节点时保留全部顶层节点并以接口标题为标题', () => {
    const result = normalizeMubuDocument({
      name: '接口标题',
      definition: {
        nodes: [
          { id: 'a', text: '内容一', children: [{ id: 'a1', text: '子项' }] },
          { id: 'b', text: '内容二' }
        ]
      }
    })
    expect(result.title).toBe('接口标题')
    expect(result.content.content).toHaveLength(2)
    expect(nodeLabel(result.content.content![0])).toBe('内容一')
  })

  it('空文档回退为一个空节点', () => {
    const result = normalizeMubuDocument({ name: '空文档', definition: { nodes: [] } })
    expect(result.title).toBe('空文档')
    expect(result.content.content).toHaveLength(1)
    expect(result.content.content![0].type).toBe('outlineNode')
  })

  it('解析相对资源地址', () => {
    expect(resolveMubuResourceUrl('/v3/api/document/image?key=1')).toBe('https://api2.mubu.com/v3/api/document/image?key=1')
    expect(resolveMubuResourceUrl('//cdn.mubu.com/a.png')).toBe('https://cdn.mubu.com/a.png')
    expect(resolveMubuResourceUrl('javascript:alert(1)')).toBeNull()
  })

  it('本地化图片并在失败时保留远程地址与告警', async () => {
    const result = normalizeMubuDocument({
      name: '图片',
      definition: {
        nodes: [
          { id: 'root', text: '图片', children: [
            { id: 'a', text: '<img src="https://cdn.example.com/ok.png">' },
            { id: 'b', text: '<img src="https://cdn.example.com/fail.png">' }
          ] }
        ]
      }
    })
    const warnings = await localizeDocumentImages(result.content, async (url) =>
      url.includes('ok') ? { assetId: 'a_ok' } : null
    )
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('fail.png')
    const nodes = result.content.content ?? []
    expect(nodes[0].content?.[0].attrs?.assetId).toBe('a_ok')
    expect(nodes[1].content?.[0].attrs?.assetId).toBeNull()
    expect(nodes[1].content?.[0].attrs?.src).toContain('fail.png')
  })
})

describe('outline helpers', () => {
  it('导图数据跳过空的占位节点', () => {
    const result = normalizeMubuDocument({
      name: '导图',
      definition: {
        nodes: [
          { id: 'root', text: '导图', children: [
            { id: 'a', text: '目标', children: [{ id: 'a1', text: '' }, { id: 'a2', text: '关键结果' }] },
            { id: 'b', text: '' }
          ] }
        ]
      }
    })
    const map = buildMindMapData(result.content, '导图') as any
    expect(map.data.text).toBe('导图')
    expect(map.children).toHaveLength(1)
    expect(map.children[0].data.text).toBe('目标')
    expect(map.children[0].children.map((c: any) => c.data.text)).toEqual(['关键结果'])
    let mubuIds: string[] = []
    walkOutlineTree(result.content.content, (node) => { mubuIds.push(String(node.attrs?.mubuId || '')) })
    expect(mubuIds).toContain('a2')
    expect(findNodeById(result.content, String(map.children[0].children[0].data.id))?.node.attrs?.mubuId).toBe('a2')
  })
})
