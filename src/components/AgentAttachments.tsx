import { useRef, useState } from 'react'
import type { AgentContextAttachment } from '../lib/ipc'
import { pastedTextLineCount } from '../lib/agentContext'
import { isImagePath } from '../lib/media'
import { useT } from '../i18n'
import { AgentAttachmentsPreview } from './AgentAttachmentsPreview'
import { CopyButton } from './CopyButton'
import { FileIcon } from './FileIcon'
import { Icon } from './Icon'

type FileAttachment = Extract<AgentContextAttachment, { kind: 'file' }>

export function AgentAttachments({ attachments = [], onRemove, previewImages = false }: {
  attachments?: AgentContextAttachment[]
  onRemove?: (id: string) => void
  /** Composer-only: image files can be inspected without adding their bytes to the prompt. */
  previewImages?: boolean
}) {
  const t = useT()
  const previewTriggerRef = useRef<HTMLButtonElement | null>(null)
  const [previewImage, setPreviewImage] = useState<FileAttachment | null>(null)
  const closePreview = () => {
    setPreviewImage(null)
    previewTriggerRef.current?.focus()
  }
  if (!attachments.length) return null
  return (
    <>
      <div className="flex max-h-[220px] min-w-0 flex-col gap-1 overflow-y-auto" aria-label={t('agent.context.attachments')}>
        {attachments.map(item => {
          const remove = onRemove ? (
            <button type="button" onClick={() => onRemove(item.id)} aria-label={t('agent.context.remove')}
              className="flex h-4 w-4 shrink-0 items-center justify-center rounded-[3px] text-muted/70 hover:bg-hover hover:text-fg">
              <Icon name="close" size={10} />
            </button>
          ) : null
          if (item.kind === 'pasted-text') {
            return (
              <div key={item.id} className="flex min-w-0 items-center gap-1 rounded-[var(--r-row)] border border-line-soft bg-agent-block px-2 py-1 text-xs">
                <Icon name="clipboard" size={13} className="shrink-0 text-muted" />
                <span className="min-w-0 flex-1 truncate text-fg/80">
                  {t('agent.context.pastedText', { count: pastedTextLineCount(item.text) })}
                </span>
                {remove}
              </div>
            )
          }
          // A file attachment holds an absolute path; its text is the file's own content when Tide could
          // read it, because that path may sit outside the agent's sandbox where the model cannot open it.
          if (item.kind === 'file') {
            const preview = previewImages && isImagePath(item.path) ? (
              <button
                type="button"
                aria-label={t('agent.context.previewImage')}
                aria-haspopup="dialog"
                title={t('agent.context.previewImage')}
                onClick={(event) => {
                  previewTriggerRef.current = event.currentTarget
                  setPreviewImage(item)
                }}
                className="flex h-4 w-4 shrink-0 items-center justify-center rounded-[3px] text-muted/70 hover:bg-hover hover:text-fg"
              >
                <Icon name="eye" size={12} />
              </button>
            ) : null
            return (
              <div key={item.id} className="flex min-w-0 items-center gap-1 rounded-[var(--r-row)] border border-line-soft bg-agent-block px-2 py-1 text-xs">
                <FileIcon name={item.path} size={13} />
                <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-fg/80" title={item.path}>
                  {item.label && item.label !== item.path ? item.label : item.path.split('/').pop()}
                </span>
                {item.text
                  ? <span className="shrink-0 text-2xs text-muted">
                      {t('agent.context.pastedText', { count: pastedTextLineCount(item.text) })}
                    </span>
                  : null}
                {preview}
                {remove}
              </div>
            )
          }
          return (
            <div key={item.id} className="min-w-0 rounded-[var(--r-row)] border border-line-soft bg-agent-block px-2 py-1 text-xs">
              <details>
                <summary className="cursor-pointer break-all text-fg/80">
                  {item.kind === 'editor-selection'
                    ? (item.rel ?? item.label) + ' · ' + item.startLine + ':' + item.startColumn + '–' + item.endLine + ':' + item.endColumn
                    : item.label}
                  {item.kind === 'editor-selection' && item.unsaved
                    ? <span className="ml-1 text-muted">({t('agent.context.unsaved')})</span> : null}
                </summary>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-2xs text-muted">
                  <time dateTime={new Date(item.capturedAt).toISOString()}>{new Date(item.capturedAt).toLocaleString()}</time>
                  {item.kind === 'terminal-selection'
                    ? <span>{t('agent.context.startup', { path: item.startupRel === null ? t('agent.context.locationUnavailable') : item.startupRel || '.' })}</span> : null}
                  <CopyButton text={item.text} label={t('agent.context.copy')} tip={t('agent.context.copy')} iconOnly />
                </div>
                <pre className="mt-1 max-h-[140px] overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] text-fg/80">{item.text}</pre>
              </details>
              {onRemove ? (
                <button type="button" onClick={() => onRemove(item.id)} aria-label={t('agent.context.remove')}
                  className="mt-1 flex items-center gap-1 text-muted hover:text-fg">
                  <Icon name="close" size={11} />{t('agent.context.remove')}
                </button>
              ) : null}
            </div>
          )
        })}
      </div>
      {previewImage ? <AgentAttachmentsPreview item={previewImage} onClose={closePreview} /> : null}
    </>
  )
}
