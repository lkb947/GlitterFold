import { useEffect, useRef, useState } from 'react'
import { FileText, Loader2, Search, X } from 'lucide-react'
import type { SearchHit } from '@shared/types'
import { errorMessage, useAppStore } from '../store'

interface SearchOverlayProps {
  onClose: () => void
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function Highlighted({ text, query }: { text: string; query: string }) {
  const q = query.trim()
  if (!q) return <>{text}</>
  try {
    const parts = text.split(new RegExp(`(${escapeRegExp(q)})`, 'ig'))
    return (
      <>
        {parts.map((part, i) =>
          part.toLowerCase() === q.toLowerCase() ? <mark key={i}>{part}</mark> : <span key={i}>{part}</span>
        )}
      </>
    )
  } catch {
    return <>{text}</>
  }
}

export function SearchOverlay({ onClose }: SearchOverlayProps) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<SearchHit[]>([])
  const [loading, setLoading] = useState(false)
  const [active, setActive] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const openDocument = useAppStore((s) => s.openDocument)
  const toast = useAppStore((s) => s.toast)

  useEffect(() => {
    setTimeout(() => inputRef.current?.focus(), 30)
  }, [])

  useEffect(() => {
    const q = query.trim()
    if (!q) {
      setResults([])
      setLoading(false)
      setActive(0)
      return
    }
    setLoading(true)
    let canceled = false
    const timer = setTimeout(async () => {
      try {
        const hits = await window.glitterfold.workspace.search(q)
        if (!canceled) {
          setResults(hits)
          setActive(0)
        }
      } catch (err) {
        if (!canceled) toast(`搜索失败：${errorMessage(err)}`, 'error')
      } finally {
        if (!canceled) setLoading(false)
      }
    }, 150)
    return () => {
      canceled = true
      clearTimeout(timer)
    }
  }, [query, toast])

  const choose = async (hit: SearchHit) => {
    onClose()
    await openDocument(hit.docId, hit.nodeId)
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((i) => Math.min(results.length - 1, i + 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((i) => Math.max(0, i - 1))
    } else if (e.key === 'Enter' && results[active]) {
      e.preventDefault()
      void choose(results[active])
    }
  }

  return (
    <div
      className="modal-backdrop search-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="search-panel" role="dialog" aria-modal="true" onKeyDown={onKeyDown}>
        <div className="search-input-row">
          <Search size={18} className="search-input-icon" />
          <input
            ref={inputRef}
            className="search-input"
            value={query}
            placeholder="搜索文档标题、节点正文、备注与代码块…"
            onChange={(e) => setQuery(e.target.value)}
          />
          {loading ? <Loader2 size={16} className="spin search-spinner" /> : null}
          <button className="icon-btn" onClick={onClose} aria-label="关闭搜索">
            <X size={17} />
          </button>
        </div>
        <div className="search-results">
          {!query.trim() ? (
            <div className="search-placeholder">
              <Search size={26} />
              <p>输入关键词，搜索所有文档的标题、节点内容、备注与代码块。</p>
              <div className="search-keys">
                <span><kbd>↑</kbd><kbd>↓</kbd> 选择</span>
                <span><kbd>Enter</kbd> 打开并定位节点</span>
                <span><kbd>Esc</kbd> 关闭</span>
              </div>
            </div>
          ) : !loading && results.length === 0 ? (
            <div className="search-empty">
              没有找到包含「{query.trim()}」的内容
              <span>试试更短的关键词，或检查是否在回收站里。</span>
            </div>
          ) : (
            results.map((hit, index) => (
              <button
                key={`${hit.docId}-${hit.nodeId}`}
                className={`search-result ${index === active ? 'is-active' : ''}`}
                onMouseEnter={() => setActive(index)}
                onClick={() => void choose(hit)}
              >
                <div className="search-result-top">
                  <FileText size={15} />
                  <span className="search-doc-title">{hit.docTitle}</span>
                </div>
                <div className="search-snippet">
                  <Highlighted text={hit.snippet} query={query} />
                </div>
              </button>
            ))
          )}
        </div>
        {query.trim() && results.length > 0 ? (
          <div className="search-foot">{results.length} 条结果 · 点击或按 Enter 打开并定位到对应节点</div>
        ) : null}
      </div>
    </div>
  )
}
