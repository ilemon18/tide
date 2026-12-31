import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useT } from '../i18n'
import { budget } from '../lib/memoryBudget'
import { AgentAttachmentsPreview, attachmentName, readAttachmentImage, type FileAttachment } from './AgentAttachmentsPreview'
import { FileIcon } from './FileIcon'
import { Icon } from './Icon'

// Only one full-resolution image at a time. Mounted drafts retain just the square canvases.
let thumbnails = Promise.resolve()

function drawThumbnail(canvas: HTMLCanvasElement, image: HTMLImageElement) {
  const context = canvas.getContext('2d')
  const { naturalWidth: w, naturalHeight: h } = image
  const side = Math.min(w, h)
  if (!context || !side) return false
  const size = Math.min(side, budget.agentThumbnailPixels())
  canvas.width = canvas.height = size
  context.drawImage(image, (w - side) / 2, (h - side) / 2, side, side, 0, 0, size, size)
  return true
}

function ImageTile({ item, onRemove }: { item: FileAttachment; onRemove?: (id: string) => void }) {
  const t = useT()
  const name = attachmentName(item)
  const trigger = useRef<HTMLButtonElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [open, setOpen] = useState(false)
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading')

  useEffect(() => {
    let alive = true
    let image: HTMLImageElement | undefined
    thumbnails = thumbnails.then(async () => {
      if (!alive) return
      const blob = await readAttachmentImage(item.path)
      if (!alive) return
      const url = URL.createObjectURL(blob)
      try {
        image = new Image()
        image.src = url
        await image.decode()
        if (alive && canvas.current) setStatus(drawThumbnail(canvas.current, image) ? 'ready' : 'failed')
      } finally {
        image?.removeAttribute('src')
        image = undefined
        URL.revokeObjectURL(url)
      }
    }).catch(() => {
      if (alive) setStatus('failed')
    })
    return () => {
      alive = false
      image?.removeAttribute('src')
    }
  }, [item.path])

  return (
    <div className="group/photo relative size-[var(--photo-size)] shrink-0">
      <button
        ref={trigger}
        type="button"
        aria-label={t('agent.context.previewImage')}
        aria-description={name}
        aria-haspopup="dialog"
        title={item.path}
        onClick={() => setOpen(true)}
        onKeyDown={event => {
          if (!onRemove || event.nativeEvent.isComposing || (event.key !== 'Delete' && event.key !== 'Backspace')) return
          event.preventDefault()
          event.stopPropagation()
          if (!event.repeat) onRemove(item.id)
        }}
        className="relative flex size-full flex-col items-center justify-center gap-1 overflow-hidden rounded-[10px] bg-agent-block text-muted focus-visible:outline-offset-[-2px]"
      >
        <canvas ref={canvas} aria-hidden className="absolute inset-0 size-full group-hover/photo:grayscale group-focus-within/photo:grayscale motion-safe:transition-[filter] duration-fast" />
        {status === 'loading' && <Icon name="spinner" size={16} className="motion-safe:animate-spin" />}
        {status === 'failed' && (
          <>
            <FileIcon name={item.path} size={20} />
            <span className="max-w-full truncate px-2 text-2xs">{name}</span>
          </>
        )}
        <span aria-hidden className="absolute inset-0 rounded-[inherit] border border-line-soft group-hover/photo:bg-[var(--overlay-scrim)] group-focus-within/photo:bg-[var(--overlay-scrim)] motion-safe:transition-colors duration-fast" />
      </button>
      {onRemove && (
        <button
          type="button"
          aria-label={t('agent.context.remove')}
          aria-description={name}
          data-tip={t('agent.context.remove')}
          onMouseDown={event => event.preventDefault()}
          onClick={() => onRemove(item.id)}
          className="pointer-events-none absolute right-1.5 top-1.5 flex size-7 items-center justify-center rounded-full bg-[var(--overlay-scrim-media)]/90 text-white opacity-0 hover:bg-[var(--overlay-scrim-media)] group-hover/photo:pointer-events-auto group-hover/photo:opacity-100 group-focus-within/photo:pointer-events-auto group-focus-within/photo:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100 motion-safe:transition-opacity duration-fast"
        >
          <Icon name="trash" size={16} />
        </button>
      )}
      {open && (
        <AgentAttachmentsPreview item={item}
          onLoad={image => {
            // A restored draft may acquire its first file grant when the user opens the image.
            if (status !== 'ready' && canvas.current && drawThumbnail(canvas.current, image)) setStatus('ready')
          }}
          onClose={() => {
            setOpen(false)
            trigger.current?.focus()
          }}
        />
      )}
    </div>
  )
}

export function AgentAttachmentsImages({ images, onRemove }: {
  images: FileAttachment[]
  onRemove?: (id: string) => void
}) {
  const strip = useRef<HTMLDivElement>(null)
  const previousCount = useRef(0)
  useLayoutEffect(() => {
    const row = strip.current
    if (row && images.length > previousCount.current) row.scrollLeft = row.scrollWidth
    previousCount.current = images.length
  }, [images.length])

  return (
    <div ref={strip} className="flex min-w-0 shrink-0 gap-3 overflow-x-auto overflow-y-hidden pb-1.5">
      {images.map(item => <ImageTile key={item.id + ':' + item.path} item={item} onRemove={onRemove} />)}
    </div>
  )
}
