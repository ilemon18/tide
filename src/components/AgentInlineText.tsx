import { pastedTextLineCount, pasteParts } from '../lib/agentPaste'
import type { AgentContextAttachment } from '../lib/ipc'
import { useT } from '../i18n'
import { Icon } from './Icon'

/** Render text with pasted snapshots as atomic inline blocks in their original position. */
export function AgentInlineText({
  text,
  attachments = [],
  className = '',
}: {
  text?: string
  attachments?: AgentContextAttachment[]
  className?: string
}) {
  const t = useT()
  if (!text) return null
  return (
    <span className={className}>
      {pasteParts(text, attachments).map((part, index) =>
        part.kind === 'text' ? (
          <span key={index}>{part.text}</span>
        ) : (
          <span
            key={part.attachment.id}
            className="mx-0.5 inline-flex max-w-full items-center gap-1 rounded-[var(--r-row)] border border-line-soft bg-agent-block px-1.5 py-0.5 align-middle text-xs"
          >
            <Icon name="clipboard" size={12} className="shrink-0 text-muted" />
            <span className="truncate whitespace-nowrap text-fg/80">
              {t('agent.context.pastedText', { count: pastedTextLineCount(part.attachment.text) })}
            </span>
          </span>
        ),
      )}
    </span>
  )
}
