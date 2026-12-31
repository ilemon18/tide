import { useEffect, useRef, useState } from 'react'
import { api, errorText, type AgentContextAttachment } from '../lib/ipc'
import { imageMime } from '../lib/media'
import { useT } from '../i18n'
import { Icon } from './Icon'
import { IconButton } from './Button'
import { MediaOverlay } from './overlay/Overlay'

export type FileAttachment = Extract<AgentContextAttachment, { kind: 'file' }>

export function attachmentName(item: FileAttachment) {
  return item.label && item.label !== item.path ? item.label : item.path.split(/[\\/]/).pop() || item.path
}

/** Read through an existing exact-file grant. Only an explicit preview can request a new grant. */
export async function readAttachmentImage(path: string) {
  const bytes = await api.readImage(path, '')
  // Binary IPC normally yields ArrayBuffer; some runtime paths yield Uint8Array.
  const buffer = bytes instanceof ArrayBuffer ? bytes : new Uint8Array(bytes as unknown as number[])
  return new Blob([buffer], { type: imageMime(path) })
}

export function AgentAttachmentsPreview({ item, onClose, onLoad }: {
  item: FileAttachment
  onClose: () => void
  onLoad?: (image: HTMLImageElement) => void
}) {
  const t = useT()
  const [url, setUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const name = attachmentName(item)

  useEffect(() => {
    let alive = true
    let objectUrl: string | null = null
    setUrl(null)
    setError(null)
    void api.grantFile(item.path)
      .then(grant => alive ? readAttachmentImage(grant.path) : null)
      .then(blob => {
        if (!alive || !blob) return
        objectUrl = URL.createObjectURL(blob)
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

  return (
    <MediaOverlay label={name} ariaBusy={!url && !error} initialFocusRef={closeRef} dismissOnBackdrop onClose={onClose}>
      <IconButton
        ref={closeRef}
        label={t('tabs.close')}
        onClick={onClose}
        className="absolute right-4 top-4 bg-panel shadow-popup"
      >
        <Icon name="close" />
      </IconButton>
      {error ? (
        <div role="alert" className="max-w-md rounded-[var(--r-popup)] bg-popup px-4 py-3 text-center text-xs text-danger shadow-popup">
          {error}
        </div>
      ) : url ? (
        <img
          src={url}
          alt={name}
          onLoad={event => onLoad?.(event.currentTarget)}
          className="block h-auto max-h-[calc(100dvh-64px)] w-auto max-w-[calc(100dvw-64px)] object-contain"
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
    </MediaOverlay>
  )
}
