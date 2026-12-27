import { useSyncExternalStore } from 'react'
import { useT } from '../i18n'
import { projectChoice, saveProjectChoice, subscribeProjectChoices } from '../lib/agentProjectDefaults'
import { useAgent } from '../store/agent'
import { useUi } from '../store/ui'
import type { MenuItem } from './ContextMenu'

export function useProjectDefaultsItem({
  root, chatId, disabled, hasProvider,
}: { root: string; chatId: string; disabled: boolean; hasProvider: boolean }): MenuItem {
  const t = useT()
  const active = useSyncExternalStore(subscribeProjectChoices, () => !!projectChoice(root))
  const toggle = () => {
    const chat = useAgent.getState().chats[chatId]
    if (!chat || chat.root !== root || chat.status === 'running') return
    if (!saveProjectChoice(root, active ? null : chat)) {
      useUi.getState().toast(t('agent.project.saveFailed'), 'error')
    }
  }
  return {
    label: t('agent.project.label'),
    tip: t(active ? 'agent.project.disable' : 'agent.project.enable'),
    icon: 'pin',
    checked: active,
    disabled: disabled || (!hasProvider && !active),
    onClick: toggle,
  }
}
