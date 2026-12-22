import { useEffect, useRef, useState } from 'react'
import { api, errorText, type AgentContextAttachment } from '../lib/ipc'
import { imageMime } from '../lib/media'
import { useT } from '../i18n'
import { Icon } from './Icon'
import { IconButton } from './Button'
import { MediaOverlay } from './overlay/Overlay'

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

  return (
    <MediaOverlay label={name} ariaBusy={!url && !error} initialFocusRef={closeRef} dismissOnBackdrop onClose={onClose}>
      <IconButton
        ref={closeRef}
        label={t('tabs.close')}
        onClick={onClose}
        className="absolute right-4 top-4 bg-panel shadow-popup"
      >
        <Icon name="close" size={14} />
      </IconButton>
      {error ? (
        <div role="alert" className="max-w-md rounded-[var(--r-popup)] bg-popup px-4 py-3 text-center text-xs text-danger shadow-popup">
          {error}
        </div>
      ) : url ? (
        <img
          src={url}
          alt={name}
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
