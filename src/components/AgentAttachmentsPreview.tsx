import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api, errorText, type AgentContextAttachment } from '../lib/ipc'
import { imageMime } from '../lib/media'
import { useT } from '../i18n'
import { Icon } from './Icon'

type FileAttachment = Extract<AgentContextAttachment, { kind: 'file' }>

/** Load an image attachment only after it is opened, and keep its bytes out of the prompt. */
export function AgentAttachmentsPreview({ item, onClose }: {
  item: FileAttachment
  onClose: () => void
}) {
  const t = useT()
  const [url, setUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const name = item.label && item.label !== item.path ? item.label : item.path.split(/[\\/]/).pop() || item.path

  useEffect(() => {
    closeRef.current?.focus()
  }, [])

  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopImmediatePropagation()
        onClose()
      } else if (event.key === 'Tab') {
        event.preventDefault()
        closeRef.current?.focus()
      }
    }
    window.addEventListener('keydown', keydown, true)
    return () => window.removeEventListener('keydown', keydown, true)
  }, [onClose])

  useEffect(() => {
    let alive = true
    let objectUrl: string | null = null
    let mime = imageMime(item.path)
    setUrl(null)
    setError(null)
    void api.grantFile(item.path)
      .then(grant => {
        mime = imageMime(grant.path)
        return api.readImage(grant.path, '')
      })
      .then(bytes => {
        if (!alive) return
        // Binary IPC normally yields ArrayBuffer; some runtime paths yield Uint8Array, cover both.
        const buffer = bytes instanceof ArrayBuffer ? bytes : new Uint8Array(bytes as unknown as number[])
        objectUrl = URL.createObjectURL(new Blob([buffer], { type: mime }))
        setUrl(objectUrl)
      })
      .catch(caught => {
        if (alive) setError(errorText(caught))
      })
    return () => {
      alive = false
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [item.path])

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={name}
      aria-busy={!url && !error}
      tabIndex={-1}
      data-shortcut-dialog
      className="fixed inset-0 z-[var(--z-dialog)] flex items-center justify-center bg-black/70 p-6"
      onMouseDown={event => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <button
        ref={closeRef}
        type="button"
        aria-label={t('tabs.close')}
        title={t('tabs.close')}
        onClick={onClose}
        className="absolute right-4 top-4 flex h-8 w-8 items-center justify-center rounded-full bg-panel text-muted shadow-popup transition-colors duration-fast hover:bg-hover hover:text-fg"
      >
        <Icon name="close" size={14} />
      </button>
      {error ? (
        <div role="alert" className="max-w-md rounded-[var(--r-popup)] border border-line-soft bg-panel px-4 py-3 text-center text-xs text-danger shadow-popup">
          {error}
        </div>
      ) : url ? (
        <img
          src={url}
          alt={name}
          className="block h-auto max-h-[calc(100vh-64px)] w-auto max-w-[calc(100vw-64px)] object-contain shadow-popup"
          onError={() => {
            setUrl(null)
            setError(t('image.previewFailed'))
          }}
        />
      ) : (
        <div role="status" aria-label={t('app.imagePreview')} className="flex items-center justify-center text-muted">
          <Icon name="refresh" size={18} className="animate-spin" />
        </div>
      )}
    </div>,
    document.body,
  )
}
