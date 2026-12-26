import { useState } from 'react'
import { X } from 'lucide-react'

interface TagEditorProps {
  tags: string[]
  onChange: (tags: string[]) => void
  placeholder?: string
  compact?: boolean
}

export function normalizeTagList(list: string[]): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of list) {
    let tag = String(raw ?? '').trim().replace(/^#+/, '').trim().slice(0, 40)
    if (!tag) continue
    const key = tag.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(tag)
    if (out.length >= 30) break
  }
  return out
}

export function TagEditor({ tags, onChange, placeholder = '添加标签…', compact }: TagEditorProps) {
  const [input, setInput] = useState('')

  const commit = (raw: string) => {
    const additions = raw
      .split(/[,，]/)
      .map((t) => t.trim())
      .filter(Boolean)
    if (!additions.length) {
      setInput('')
      return
    }
    onChange(normalizeTagList([...tags, ...additions]))
    setInput('')
  }

  const remove = (tag: string) => onChange(tags.filter((t) => t !== tag))

  return (
    <div className={`tag-editor ${compact ? 'is-compact' : ''}`}>
      {tags.map((tag) => (
        <span key={tag} className="tag-chip">
          <span>{tag}</span>
          <button
            type="button"
            className="tag-chip-remove"
            onClick={() => remove(tag)}
            title={`移除标签 ${tag}`}
            aria-label={`移除标签 ${tag}`}
          >
            <X size={11} />
          </button>
        </span>
      ))}
      <input
        className="tag-input"
        value={input}
        placeholder={tags.length ? '继续添加…' : placeholder}
        maxLength={40}
        onChange={(e) => setInput(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ',' || e.key === '，') {
            e.preventDefault()
            commit(input)
          } else if (e.key === 'Backspace' && !input && tags.length) {
            e.preventDefault()
            remove(tags[tags.length - 1])
          }
        }}
        onBlur={() => {
          if (input.trim()) commit(input)
        }}
      />
    </div>
  )
}
