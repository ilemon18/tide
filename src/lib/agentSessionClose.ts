import { t } from '../i18n'
import type { Tab } from '../store/tabs'
import { agentBridge } from './agentBridge'

/** Close Unmodified leaves unsent work in place without a discard prompt. */
export function isUnmodifiedCloseTarget(tab: Tab): boolean {
  return !tab.pinned && !tab.dirty && (tab.kind !== 'chat' || !agentBridge.unsentWork(tab.id.slice('chat:'.length)))
}

/** Keep references only until the dialog settles. A new draft or queue of the same size needs fresh consent. */
export function captureAgentClose(tabs: readonly Tab[]) {
  const chats = tabs.filter(tab => tab.kind === 'chat').map(tab => {
    const id = tab.id.slice('chat:'.length)
    return { tab, id, work: agentBridge.unsentWork(id) }
  })
  const affected = chats.filter(chat => chat.work)
  const message = affected.length ? t('agent.close.unsent', {
    chats: affected.length,
    drafts: affected.filter(chat => chat.work?.draft).length,
    queued: affected.reduce((count, chat) => count + (chat.work?.queue?.length ?? 0), 0),
  }) : ''
  return {
    message,
    matches(current: readonly Tab[]) {
      const remaining = new Set(current.filter(tab => tab.kind === 'chat'))
      return remaining.size === chats.length && chats.every(({ tab, id, work }) => {
        const next = agentBridge.unsentWork(id)
        return remaining.has(tab) && work?.draft === next?.draft && work?.queue === next?.queue
      })
    },
  }
}
