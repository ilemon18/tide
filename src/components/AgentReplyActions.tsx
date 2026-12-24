import { useState } from 'react'
import { agentReplyText, replyQuoteFromMessage } from '../lib/agentReplyContext'
import { errorText } from '../lib/ipc'
import type { AgentMessage } from '../store/agent'
import { useAgent } from '../store/agent'
import { useUi } from '../store/ui'
import { useT } from '../i18n'
import { CopyButton } from './CopyButton'
import { ContextMenu } from './ContextMenu'
import { Icon } from './Icon'
import { formatClockTime } from './AgentTurnStatus'
import { formatAgentDuration } from '../lib/agentDuration'

const actionClass = 'inline-flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[var(--r-row)] text-muted transition-colors duration-fast enabled:hover:bg-hover enabled:hover:text-fg enabled:active:bg-hover-strong focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-40'

type Props = {
  chatId: string
  message: AgentMessage
  chatProvider: string
  getText: () => string
}

/** Orca-style reply footer: copy, reply, fork, hand off, then the local completion time. */
export function AgentReplyActions({ chatId, message, chatProvider, getText }: Props) {
  const t = useT()
  const providers = useAgent(state => state.providers)
  const [menu, setMenu] = useState<{ x: number; y: number; anchor: HTMLElement } | null>(null)
  const [busy, setBusy] = useState(false)
  const replyText = agentReplyText(message)
  const canReply = !!replyText
  const canBranch = message.completion === 'completed'
  const targets = (providers ?? []).filter(provider =>
    provider.installed && provider.supported && provider.id !== chatProvider)
  const handOffDisabled = !canBranch || busy || targets.length === 0
  const handOffHint = targets.length === 0 ? t('agent.reply.handOffEmpty') : t('agent.reply.handOff')
  const time = message.completion === 'completed' && message.completedAt !== undefined && Number.isFinite(message.completedAt)
    ? formatClockTime(message.completedAt) : null
  // The completed footer replaces AgentTurnStatus, so carry the duration text here instead of hiding it in a tooltip.
  const duration = time && message.durationMs !== undefined
    ? t('agent.completion.duration', { duration: formatAgentDuration(message.durationMs / 1000) })
    : null

  const failed = (error: unknown) => {
    const detail = errorText(error)
    useUi.getState().toast(detail || t('agent.reply.failed'), 'error')
  }

  return (
    <div className="flex min-h-[22px] flex-wrap items-center gap-0.5 text-2xs text-muted">
      <CopyButton
        getText={getText}
        label={t('agent.reply.copy')}
        tip={t('agent.reply.copy')}
        iconOnly
        iconSize={13}
        className={actionClass}
      />
      {canReply ? (
        <button
          type="button"
          aria-label={t('agent.reply.reply')}
          data-tip={t('agent.reply.reply')}
          title={t('agent.reply.reply')}
          onClick={() => {
            const quote = replyQuoteFromMessage(message)
            if (quote) useAgent.getState().setReplyTarget(chatId, quote)
          }}
          className={actionClass}
        >
          <Icon name="reply" size={13} />
        </button>
      ) : null}
      {canBranch ? (
        <button
          type="button"
          aria-label={t('agent.reply.fork')}
          data-tip={t('agent.reply.fork')}
          title={t('agent.reply.fork')}
          disabled={busy}
          onClick={() => {
            setBusy(true)
            void useAgent.getState().forkChatFrom(chatId, message.id).then(id => {
              if (!id) useUi.getState().toast(t('agent.reply.failed'), 'error')
            }).catch(failed).finally(() => setBusy(false))
          }}
          className={actionClass}
        >
          <Icon name="fork" size={13} />
        </button>
      ) : null}
      {canBranch ? (
        <button
          type="button"
          aria-label={handOffHint}
          data-tip={handOffHint}
          title={handOffHint}
          disabled={handOffDisabled}
          onClick={(event) => {
            if (handOffDisabled) return
            const rect = event.currentTarget.getBoundingClientRect()
            setMenu({ x: rect.left, y: rect.bottom + 4, anchor: event.currentTarget })
          }}
          className={actionClass}
        >
          <Icon name="arrow-up" size={13} />
        </button>
      ) : null}
      {time ? (
        <span className="ml-1 flex min-w-0 flex-wrap items-center gap-1 text-2xs tabular-nums text-muted">
          {duration ? <span>{duration}</span> : null}
          {duration ? <span aria-hidden="true">·</span> : null}
          <time dateTime={new Date(message.completedAt!).toISOString()}>{time}</time>
        </span>
      ) : null}
      {menu ? (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          anchor={menu.anchor}
          onClose={() => setMenu(null)}
          minWidth={180}
          items={targets.map(provider => ({
            type: 'item' as const,
            label: provider.name,
            icon: 'agent' as const,
            onClick: () => {
              setMenu(null)
              setBusy(true)
              void useAgent.getState().handOffChatFrom(chatId, message.id, provider.id).then(id => {
                if (!id) useUi.getState().toast(t('agent.reply.failed'), 'error')
              }).catch(failed).finally(() => setBusy(false))
            },
          }))}
        />
      ) : null}
    </div>
  )
}
