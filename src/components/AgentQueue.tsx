import { memo, useId, useState } from 'react'
import { useT } from '../i18n'
import { useAgent, type AgentQueuedMessage } from '../store/agent'
import type { AgentDraft } from '../lib/agentCommand'
import { Icon } from './Icon'
import { commandOptionLabel } from './AgentTags'
import { CopyButton } from './CopyButton'
import { AgentAttachments } from './AgentAttachments'
import { serializeInlineAttachments } from '../lib/agentContext'
import { expandPasteTokens, topAttachments } from '../lib/agentPaste'
import { AgentInlineText } from './AgentInlineText'
import { serializeReplyQuote } from '../lib/agentReplyContext'

/** Queued prompt plus the metadata that will be sent with it. */
function serializeQueuedMessage(item: AgentDraft): string {
  const parts: string[] = []
  if (item.quote) parts.push(serializeReplyQuote(item.quote))
  if (item.command) {
    const optionLabel = commandOptionLabel(item.command, item.commandOption)
    parts.push(optionLabel ? `/${item.command} · ${optionLabel}` : `/${item.command}`)
  }
  for (const skill of item.skills ?? []) parts.push(`$${skill.name} (${skill.path})`)
  for (const mention of item.mentions ?? []) parts.push(`@${mention.rel}`)
  const attachments = serializeInlineAttachments(item.text, item.attachments)
  if (attachments) parts.push(attachments)
  if (item.text) parts.push(expandPasteTokens(item.text, item.attachments))
  return parts.join('\n')
}

type Props = {
  chatId: string
  items: AgentQueuedMessage[]
  paused: boolean
  running: boolean
  busy: boolean
  unavailable: boolean
  waiting: boolean
  onFollow: () => void
}

const iconButton = 'flex h-5 w-5 shrink-0 items-center justify-center rounded-[3px] text-muted hover:bg-hover hover:text-fg disabled:cursor-not-allowed disabled:opacity-35'
const actionButton = 'shrink-0 rounded-[3px] px-1.5 py-0.5 text-accent hover:bg-accent/10 disabled:cursor-not-allowed disabled:opacity-40'

/** Streaming updates leave the queue alone. Build attachment copy text only on demand. */
export const AgentQueue = memo(function AgentQueue({
  chatId, items, paused, running, busy, unavailable, waiting, onFollow,
}: Props) {
  const t = useT()
  const listId = useId()
  const [expanded, setExpanded] = useState(true)
  const head = items[0]
  const barrier = items.findIndex(item => item.action)
  const blocked = waiting && !head.action
  const resume = paused || (!running && !blocked && !unavailable)
  const toggle = () => {
    const accepted = useAgent.getState().setQueuePaused(chatId, head.id, !resume)
    if (accepted && resume && !running) onFollow()
  }

  return (
    <div className="min-w-0 rounded-[var(--r-row)] border border-line-soft bg-agent-field text-2xs text-muted">
      <div className="flex items-center gap-1 px-1 py-0.5">
        <button type="button" aria-expanded={expanded} aria-controls={expanded ? listId : undefined}
          className="flex min-w-0 items-center gap-1 rounded-[3px] bg-agent-field px-1 py-1 hover:bg-hover"
          onClick={() => setExpanded(value => !value)}>
          <Icon name={expanded ? 'chevron-down' : 'chevron-right'} size={12} className="shrink-0" />
          <span className={paused ? 'truncate text-warning' : 'truncate'}>{t(paused ? 'agent.queue.paused' : 'agent.queue.badge')}</span>
          <span className="rounded-full bg-hover-strong px-1.5 font-medium tabular-nums text-fg">{items.length}</span>
        </button>
        <span role="status" className="flex-1 truncate text-warning" data-tip={blocked ? t('agent.queue.waiting') : undefined}>{blocked && t('agent.queue.waiting')}</span>
        <button type="button" className={actionButton} disabled={busy || (resume && (unavailable || blocked))}
          data-tip={resume ? t('agent.queue.resumeHint') : t('agent.queue.pauseHint')} onClick={toggle}>
          {t(resume ? 'agent.queue.resume' : 'agent.queue.pause')}
        </button>
      </div>
      {expanded && (
        <ol id={listId} className="max-h-[min(220px,24dvh)] bg-panel/40 overflow-y-auto overscroll-contain">
          {items.map((item, index) => {
            const attachments = topAttachments(item.text, item.attachments)
            const option = item.command ? commandOptionLabel(item.command, item.commandOption) : ''
            const canUp = index > 0 && !items[index - 1].action
            const canDown = index + 1 < items.length && !items[index + 1].action
            const beforeBarrier = barrier < 0 || index < barrier
            return (
              <li key={item.id} className="border-t border-line-soft px-2 py-1">
                {attachments.length > 0 && <AgentAttachments attachments={attachments} />}
                {item.quote && (
                  <div className="flex min-w-0 items-center gap-1 text-2xs text-muted">
                    <Icon name="reply" size={10} className="shrink-0 text-accent" />
                    <span className="truncate">{item.quote.text}</span>
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-1">
                  <span className="tabular-nums">{index + 1}</span>
                  <div className="flex min-w-16 flex-1 items-center gap-1 overflow-hidden">
                    {item.command && (
                      <span className="max-w-[50%] shrink-0 truncate rounded-[3px] bg-accent/10 px-1 font-mono text-accent">
                        /{item.command}{option ? ' · ' + option : ''}
                      </span>
                    )}
                    {item.skills?.slice(0, 2).map(skill => (
                      <span key={skill.path} className="max-w-[25%] shrink-0 truncate font-mono">${skill.name}</span>
                    ))}
                    {(item.skills?.length ?? 0) > 2 && <span>+{(item.skills?.length ?? 0) - 2}</span>}
                    <AgentInlineText text={item.text} attachments={item.attachments}
                      className={item.action ? 'truncate font-medium text-warning' : 'truncate text-fg/80'} />
                  </div>
                  <div className="ml-auto flex items-center gap-0.5">
                    {!item.action && (canUp || canDown) && ([-1, 1] as const).map(direction => {
                      const label = t(direction < 0 ? 'agent.queue.up' : 'agent.queue.down')
                      return (
                        <button key={direction} type="button" className={iconButton} aria-label={label} data-tip={label}
                          disabled={busy || !(direction < 0 ? canUp : canDown)}
                          onClick={() => useAgent.getState().moveQueued(chatId, item.id, direction)}>
                          <Icon name={direction < 0 ? 'arrow-up' : 'arrow-down'} size={12} />
                        </button>
                      )
                    })}
                    {beforeBarrier && (
                      <button type="button" className={actionButton} disabled={busy || unavailable || waiting}
                        data-tip={t(running ? 'agent.queue.pending' : 'agent.queue.now')}
                        onClick={() => {
                          void useAgent.getState().interjectQueued(chatId, item.id).then(accepted => {
                            if (accepted) onFollow()
                          })
                        }}>
                        {t(running ? 'agent.queue.send' : 'agent.queue.now')}
                      </button>
                    )}
                    <CopyButton getText={() => serializeQueuedMessage(item)} label={t('agent.copy.queued')}
                      tip={t('agent.copy.queued')} iconOnly className="h-5 w-5" />
                    {item.action !== 'restart-session' && (
                      <button type="button" aria-label={t('agent.queue.edit')} data-tip={t('agent.queue.edit')}
                        className={iconButton} disabled={busy} onClick={() => useAgent.getState().editQueued(chatId, item.id)}>
                        <Icon name="edit" size={11} />
                      </button>
                    )}
                    <button type="button" aria-label={t('agent.queue.remove')} data-tip={t('agent.queue.remove')}
                      className={iconButton} disabled={busy} onClick={() => useAgent.getState().removeQueued(chatId, item.id)}>
                      <Icon name="close" size={12} />
                    </button>
                  </div>
                </div>
              </li>
            )
          })}
        </ol>
      )}
    </div>
  )
})
