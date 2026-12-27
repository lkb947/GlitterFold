import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { marked } from 'marked'
import { Check, Copy, FileCode2 } from 'lucide-react'
import type { PMDoc } from '@shared/types'
import { errorMessage, useAppStore } from '../store'
import { resolveAssetSrc } from '../lib/assetUrl'
import { isMobilePlatform } from '../platform'

export interface MarkdownViewHandle {
  flush: () => Promise<void>
}

interface MarkdownViewProps {
  docId: string
  content: PMDoc
  onApply: (content: PMDoc) => void
}

function sanitizePreviewHtml(raw: string): string {
  const parser = new DOMParser()
  const doc = parser.parseFromString(`<div id="__md_root__">${raw}</div>`, 'text/html')
  const root = doc.getElementById('__md_root__')
  if (!root) return ''
  root.querySelectorAll('script,style,iframe,object,embed,form,link,meta,base,noscript').forEach((el) => el.remove())
  root.querySelectorAll('*').forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase()
      const value = attr.value.trim()
      if (name.startsWith('on')) {
        el.removeAttribute(attr.name)
      } else if ((name === 'href' || name === 'src') && /^(javascript:|vbscript:)/i.test(value)) {
        el.removeAttribute(attr.name)
      } else if (name === 'src' && !/^(https?:|asset:|data:image\/)/i.test(value)) {
        el.removeAttribute(attr.name)
      }
    }
    if (el.tagName === 'A') {
      el.setAttribute('target', '_blank')
      el.setAttribute('rel', 'noopener noreferrer nofollow')
    }
  })
  root.querySelectorAll('blockquote').forEach((bq) => {
    const walker = doc.createTreeWalker(bq, NodeFilter.SHOW_TEXT)
    let node = walker.nextNode()
    while (node) {
      const textNode = node as Text
      if (textNode.data.includes('[!NOTE]')) {
        textNode.data = textNode.data.replace(/^\s*\[!NOTE\]\s*/, '')
        bq.classList.add('md-note')
        break
      }
      node = walker.nextNode()
    }
  })
  root.querySelectorAll('img[src^="asset:"]').forEach((el) => {
    const src = el.getAttribute('src') || ''
    const resolved = resolveAssetSrc(src)
    if (resolved) el.setAttribute('src', resolved)
  })
  return root.innerHTML
}

function renderPreview(markdown: string): string {
  try {
    const raw = marked.parse(markdown, { gfm: true, breaks: false }) as string
    return sanitizePreviewHtml(raw)
  } catch {
    return ''
  }
}

export const MarkdownView = forwardRef<MarkdownViewHandle, MarkdownViewProps>(function MarkdownView(
  { docId, content, onApply },
  ref
) {
  const toast = useAppStore((s) => s.toast)
  const [text, setText] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [previewHtml, setPreviewHtml] = useState('')
  const mobile = isMobilePlatform()
  const [copied, setCopied] = useState(false)
  const [mobilePane, setMobilePane] = useState<'edit' | 'preview'>('edit')
  const textRef = useRef('')
  const dirtyRef = useRef(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const docIdRef = useRef(docId)
  const onApplyRef = useRef(onApply)
  docIdRef.current = docId
  onApplyRef.current = onApply

  const applyNow = async (value: string): Promise<void> => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    try {
      const res = await window.glitterfold.workspace.markdownToContent(value)
      if (useAppStore.getState().activeDoc?.id !== docIdRef.current) return
      onApplyRef.current(res.content)
      dirtyRef.current = false
    } catch (err) {
      toast(`Markdown 同步失败：${errorMessage(err)}`, 'error')
    }
  }

  const flush = async (): Promise<void> => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    if (dirtyRef.current) await applyNow(textRef.current)
  }

  useImperativeHandle(ref, () => ({ flush }), [])

  useEffect(() => {
    let cancelled = false
    window.glitterfold.workspace
      .contentToMarkdown(content)
      .then((md) => {
        if (cancelled) return
        textRef.current = md
        setText(md)
        setPreviewHtml(renderPreview(md))
        setLoaded(true)
      })
      .catch((err) => {
        if (cancelled) return
        setLoaded(true)
        toast(`读取 Markdown 失败：${errorMessage(err)}`, 'error')
      })
    return () => {
      cancelled = true
    }
    // mount only: content is read once when entering Markdown mode
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current)
        timerRef.current = null
      }
      if (dirtyRef.current) void applyNow(textRef.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleChange = (value: string) => {
    textRef.current = value
    dirtyRef.current = true
    setText(value)
    setPreviewHtml(renderPreview(value))
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => {
      timerRef.current = null
      void applyNow(value)
    }, 450)
  }

  const copyMarkdown = async () => {
    try {
      await navigator.clipboard.writeText(textRef.current)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      toast('复制失败', 'error')
    }
  }

  return (
    <div className="markdown-view">
      <div className="markdown-bar">
        <div className="markdown-bar-info">
          <FileCode2 size={15} />
          <strong>Markdown 模式</strong>
          <span>{mobile ? '修改会自动同步回大纲并保存' : '左侧编辑 · 右侧实时预览 · 修改会自动同步回大纲并保存'}</span>
        </div>
        {mobile ? null : (
          <button className="btn btn-ghost btn-small" onClick={() => void copyMarkdown()} title="复制 Markdown 原文">
            {copied ? <Check size={14} /> : <Copy size={14} />}
            {copied ? '已复制' : '复制 Markdown'}
          </button>
        )}
      </div>
      {mobile ? (
        <div className="markdown-mobile-switch">
          <div className="segmented">
            <button className={mobilePane === 'edit' ? 'is-active' : ''} onClick={() => setMobilePane('edit')}>
              编辑
            </button>
            <button className={mobilePane === 'preview' ? 'is-active' : ''} onClick={() => setMobilePane('preview')}>
              预览
            </button>
          </div>
          <button className="btn btn-ghost btn-small" onClick={() => void copyMarkdown()} title="复制 Markdown 原文">
            {copied ? <Check size={14} /> : <Copy size={14} />}
            {copied ? '已复制' : '复制 Markdown'}
          </button>
        </div>
      ) : null}
      <div className={`markdown-panes ${mobile ? `mobile-${mobilePane}` : ''}`}>
        <textarea
          className="markdown-source"
          spellCheck={false}
          value={text}
          disabled={!loaded}
          placeholder={
            loaded
              ? '# 在这里写 Markdown…\n\n- 支持标题、列表、任务、引用、代码块（```语言）、表格、链接与图片'
              : '正在转换…'
          }
          onChange={(e) => handleChange(e.target.value)}
          onBlur={() => void flush()}
        />
        <div className="markdown-preview-wrap">
          {previewHtml ? (
            <div className="markdown-preview" dangerouslySetInnerHTML={{ __html: previewHtml }} />
          ) : (
            <div className="markdown-preview-empty">预览会显示在这里</div>
          )}
        </div>
      </div>
      <div className="markdown-hint">
        支持 GFM：标题、列表、任务、引用（<code>&gt; [!NOTE]</code> 表示节点备注）、代码块（围栏后写语言，如{' '}
        <code>```ts</code>）、表格、链接与图片（本地资源图使用 <code>asset://local/</code> 地址）。文字颜色、高亮等富文本样式在
        Markdown 模式下以纯文本显示，编辑后以 Markdown 内容为准。
      </div>
    </div>
  )
})
