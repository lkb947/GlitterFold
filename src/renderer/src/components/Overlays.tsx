import { useEffect, useRef, useState } from 'react'
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react'
import { useAppStore } from '../store'

export function DialogHost() {
  const dialog = useAppStore((s) => s.dialog)
  const closeDialog = useAppStore((s) => s.closeDialog)
  const [value, setValue] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (dialog) {
      setValue(dialog.defaultValue ?? '')
      setTimeout(() => {
        inputRef.current?.focus()
        inputRef.current?.select()
      }, 30)
    }
  }, [dialog])

  if (!dialog) return null

  const submit = () => {
    if (dialog.kind === 'prompt') {
      const trimmed = value.trim()
      if (!trimmed) return
      closeDialog(trimmed)
    } else {
      closeDialog(true)
    }
  }

  const cancel = () => closeDialog(dialog.kind === 'prompt' ? null : false)

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) cancel()
      }}
    >
      <div
        className="modal-card dialog-card"
        role="dialog"
        aria-modal="true"
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation()
            cancel()
          }
          if (e.key === 'Enter' && dialog.kind === 'prompt') {
            e.preventDefault()
            submit()
          }
        }}
      >
        <div className="dialog-title">{dialog.title}</div>
        {dialog.message ? <div className="dialog-message">{dialog.message}</div> : null}
        {dialog.kind === 'prompt' ? (
          <input
            ref={inputRef}
            className="text-input dialog-input"
            value={value}
            placeholder={dialog.placeholder}
            maxLength={120}
            onChange={(e) => setValue(e.target.value)}
          />
        ) : null}
        <div className="dialog-actions">
          <button className="btn btn-ghost" onClick={cancel}>
            取消
          </button>
          <button
            className={`btn ${dialog.danger ? 'btn-danger' : 'btn-primary'}`}
            onClick={submit}
            disabled={dialog.kind === 'prompt' && !value.trim()}
          >
            {dialog.confirmLabel ?? (dialog.kind === 'prompt' ? '确定' : '确认')}
          </button>
        </div>
      </div>
    </div>
  )
}

export function ToastHost() {
  const toasts = useAppStore((s) => s.toasts)
  const dismiss = useAppStore((s) => s.dismissToast)
  return (
    <div className="toast-host">
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast-${t.kind}`}>
          {t.kind === 'error' ? <AlertCircle size={16} /> : t.kind === 'success' ? <CheckCircle2 size={16} /> : <Info size={16} />}
          <span className="toast-text">{t.message}</span>
          <button className="icon-btn toast-close" onClick={() => dismiss(t.id)} aria-label="关闭提示">
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  )
}
