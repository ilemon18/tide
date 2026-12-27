import type { AgentTabRef, AgentTabs } from './ipc'
import { t } from '../i18n'
import { useUi } from '../store/ui'
import { budget } from './memoryBudget'
import { agentBridge } from './agentBridge'
import { hasUnsentDraft } from './agentRecovery'
import {
  flushAgentWork, forgetAgentWork, pruneAgentWork, restartBlocker, restoreAgentWork, watchAgentWork,
} from './agentRecoverySync'
import { nextAgentMenuBarRevision } from './agentMenuBar'
import { api } from './ipc'
import { chatTabId, flushAgentChatWrites, useAgent } from '../store/agent'
import { useSettings } from '../store/settings'
import { useTabs } from '../store/tabs'
import { IS_PRIMARY_WINDOW, useWorkspace } from '../store/workspace'

/**
 * Chat tabs are not part of the file session (`save_open_tabs` runs on every cursor move).
 * They live in their own tiny file, so both writes stay independent.
 */

const SAVE_DELAY = 400
let installed = false
let armed = false
let timer: ReturnType<typeof setTimeout> | null = null
let lastKey = ''
let savedTabs = new Map<string, string>()
let saveRevision = 0

function syncSession(): AgentTabs {
  const state = useTabs.getState()
  const chats = state.tabs.filter(tab => tab.kind === 'chat')
    .map(tab => ({ id: tab.id.slice('chat:'.length), root: tab.root }))
  const active = state.activeId?.startsWith('chat:') ? state.activeId.slice('chat:'.length) : null
  return watchAgentWork(chats, active, schedule)
}

/** A local copy is only restorable if the native tab list also names its owning chat and root. */
function saveSession(payload: AgentTabs, notify: boolean) {
  const revision = ++saveRevision
  savedTabs.clear()
  return api.agentTabsSave(payload.tabs, payload.active).then(() => {
    if (revision !== saveRevision) return
    savedTabs = new Map(payload.tabs.map(tab => [tab.id, tab.root]))
  }).catch(() => {
    if (revision !== saveRevision) return
    lastKey = ''
    if (notify && useSettings.getState().agentRecovery) useUi.getState().toast(t('agent.recovery.incomplete'), 'warning')
  })
}

function schedule() {
  if (!armed || !IS_PRIMARY_WINDOW) return
  // A disabled feature must not overwrite the open-chat list with an empty set
  if (!useSettings.getState().agentEnabled) return
  // Overflow can change even if the saved tab list stays exactly the same.
  const payload = syncSession()
  const key = JSON.stringify(payload)
  if (key === lastKey) return
  lastKey = key
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    timer = null
    if (!useSettings.getState().agentEnabled) return
    void saveSession(payload, false)
  }, SAVE_DELAY)
}

export function installAgentTabSync() {
  if (installed || !IS_PRIMARY_WINDOW) return
  installed = true
  useTabs.subscribe((state, previous) => {
    if (state.tabs !== previous.tabs || state.activeId !== previous.activeId) schedule()
  })
}

/** Write now (window hide / close): otherwise a just-open chat tab disappears on restart */
export function flushAgentTabs(source: 'session' | 'install' = 'session') {
  if (!armed || !IS_PRIMARY_WINDOW) return
  if (!useSettings.getState().agentEnabled) return
  if (timer) {
    clearTimeout(timer)
    timer = null
  }
  const payload = syncSession()
  lastKey = JSON.stringify(payload)
  flushAgentWork(source)
  return saveSession(payload, source !== 'install')
}

/**
 * Reopen the chat tabs of the last session. Only the primary window restores, and only chats
 * whose project root is open: a chat transcript is not useful without its workspace.
 */
export async function restoreAgentChats() {
  if (!IS_PRIMARY_WINDOW) return
  try {
    if (useSettings.getState().agentEnabled) {
      let expectedFocus = useTabs.getState().activeId
      let expectedGroup = useTabs.getState().activeGroupId
      const focusUnchanged = () => useTabs.getState().activeId === expectedFocus &&
        useTabs.getState().activeGroupId === expectedGroup
      const saved = await api.agentTabsLoad().catch(() => null)
      if (saved && useSettings.getState().agentRecovery) pruneAgentWork(saved.tabs)
      if (saved && saved.tabs.length > 0) {
        const roots = new Map(useWorkspace.getState().roots.map(root => [root.id, root.lifetime]))
        const tabs: AgentTabRef[] = saved.tabs.filter(tab => roots.has(tab.root)).slice(0, budget.agentSessionTabs())
        if (tabs.length > 0) {
          let recovered = 0
          const width = budget.restoreConcurrency()
          for (let i = 0; i < tabs.length; i += width) {
            if (!useSettings.getState().agentEnabled) break
            const batch = tabs.slice(i, i + width)
            const loaded = await Promise.all(batch.map(async ref => {
              const existed = !!useAgent.getState().chats[ref.id]
              await useAgent.getState().loadChat(ref.id, ref.root)
              return { ref, existed }
            }))
            // The transcript reads may finish in any order. Apply recovery and focus in layout order.
            for (const { ref, existed } of loaded) {
              const chat = useAgent.getState().chats[ref.id]
              // Never bind work to a missing transcript, a different root or a reopened project.
              if (!chat || chat.root !== ref.root || !useSettings.getState().agentEnabled ||
                  !useWorkspace.getState().roots.some(root => root.id === ref.root && root.lifetime === roots.get(ref.root))) continue
              if (!existed && restoreAgentWork(ref)) recovered++
              const owned = focusUnchanged()
              useTabs.getState().openChat(ref.id, ref.root, chat.title, true)
              // Only an empty pane needs to select the first restored chat.
              if (owned && !expectedFocus) {
                expectedFocus = useTabs.getState().activeId
                expectedGroup = useTabs.getState().activeGroupId
              }
              if (ref.id === saved.active && focusUnchanged()) {
                useTabs.getState().activate(chatTabId(ref.id))
              }
            }
          }
          if (recovered) useUi.getState().toast(t('agent.recovery.restored', { count: recovered }), 'info')
        }
      }
    }
  } finally {
    // From now on, tab changes are persisted (an empty set would otherwise wipe the file
    // before the restore above has finished)
    armed = true
    syncSession()
    installAgentTabSync()
  }
}

/** Closing a chat tab stops its process and lets its transcript settle before it leaves memory */
export function installAgentBridge() {
  agentBridge.flushBeforeInstall = async () => {
    await Promise.all([flushAgentChatWrites(), flushAgentTabs('install')])
  }
  agentBridge.restartBlocker = () => IS_PRIMARY_WINDOW ? restartBlocker(savedTabs) : null
  agentBridge.onChatDeleted = flushAgentTabs
  agentBridge.isChatRunning = (chatId) => useAgent.getState().chats[chatId]?.status === 'running' || !!useAgent.getState().deletingChats[chatId]
  agentBridge.unsentWork = chatId => {
    const state = useAgent.getState()
    const draft = state.chatDrafts[chatId]
    const queue = state.queues[chatId]
    const hasDraft = hasUnsentDraft(draft)
    if (hasDraft || queue?.length) return { draft: hasDraft ? draft : undefined, queue: queue?.length ? queue : undefined }
  }
  agentBridge.onTabClosed = (chatId) => {
    if (IS_PRIMARY_WINDOW) forgetAgentWork(chatId)
    // The close is authoritative even when deletion already owns the chat record.
    void api.agentMenuBarRemove(chatId, nextAgentMenuBarRevision()).catch(() => {})
    if (useAgent.getState().deletingChats[chatId]) return
    // Reopening during the transcript grace period must not revive a discarded draft or queue.
    useAgent.getState().discardUnsentWork(chatId)
    void useAgent.getState().stop(chatId)
    setTimeout(() => {
      if (!useTabs.getState().tabs.some((tab) => tab.id === chatTabId(chatId))) {
        useAgent.getState().forgetChat(chatId)
      }
    }, 2000)
  }
}
