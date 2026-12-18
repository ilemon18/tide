import { memo, useSyncExternalStore } from 'react'
import { useT } from '../i18n'
import { projectChoice, saveProjectChoice, subscribeProjectChoices } from '../lib/agentProjectDefaults'
import { useAgent } from '../store/agent'
import { useUi } from '../store/ui'
import { Icon } from './Icon'

export const AgentProjectDefaults = memo(function AgentProjectDefaults({
  root, chatId, disabled, hasProvider,
}: { root: string; chatId: string; disabled: boolean; hasProvider: boolean }) {
  const t = useT()
  const active = useSyncExternalStore(subscribeProjectChoices, () => !!projectChoice(root))
  const toggle = () => {
    const chat = useAgent.getState().chats[chatId]
    if (!chat || chat.root !== root || chat.status === 'running') return
    if (!saveProjectChoice(root, active ? null : chat)) {
      useUi.getState().toast(t('agent.project.saveFailed'), 'error')
    }
  }
  return (
    <button type="button" aria-pressed={active} aria-label={t('agent.project.label')}
      data-tip={t(active ? 'agent.project.disable' : 'agent.project.enable')}
      className="flex h-6 min-w-0 cursor-pointer items-center gap-1 rounded-[var(--r-control)] px-1.5 text-xs text-muted hover:bg-hover hover:text-fg disabled:cursor-not-allowed disabled:opacity-40 aria-pressed:bg-accent/15 aria-pressed:text-accent"
      onClick={toggle} disabled={disabled || (!hasProvider && !active)}>
      <Icon name="pin" size={12} />
      <span className="truncate">{t('agent.project.label')}</span>
    </button>
  )
})
