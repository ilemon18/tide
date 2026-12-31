import type { AgentTabs } from './ipc'
import { t } from '../i18n'
import { useUi } from '../store/ui'
import { budget } from './memoryBudget'
import { agentBridge } from './agentBridge'
import { hasUnsentDraft } from './agentRecovery'
import {
  canRestoreAgentWork, detachAgentWork, flushAgentWork, forgetAgentWork, restartBlocker, restoreAgentWork, watchAgentWork,
} from './agentRecoverySync'
import { nextAgentMenuBarRevision } from './agentMenuBar'
import { api } from './ipc'
import { chatTabId, flushAgentChatWrites, useAgent } from '../store/agent'
import { useSettings } from '../store/settings'
import { useTabs } from '../store/tabs'
import { useWorkspace } from '../store/workspace'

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
const pendingWrites = new Set<Promise<void>>()
const forgetTimers = new Map<string, ReturnType<typeof setTimeout>>()
let restoreRevision = 0
let keptOnClose = new Set<string>()
let owner: { id: string; lifetime?: symbol } | undefined

function ownsProject() {
  const current = useWorkspace.getState().roots[0]
  return !!owner && owner.id === current?.id && owner.lifetime === current.lifetime
}

function syncSession(): AgentTabs {
  const state = useTabs.getState()
  const chats = state.tabs.filter(tab => tab.kind === 'chat' && tab.root === owner?.id)
    .map(tab => ({ id: tab.id.slice('chat:'.length), root: tab.root }))
  const active = state.activeId?.startsWith('chat:') ? state.activeId.slice('chat:'.length) : null
  return watchAgentWork(chats, active, schedule)
}

/** A local copy is only restorable if the native tab list also names its owning chat and root. */
function saveSession(payload: AgentTabs, notify: boolean) {
  if (!owner || !ownsProject()) return
  const revision = ++saveRevision
  savedTabs.clear()
  const write = api.agentTabsSave(owner.id, payload.tabs, payload.active).then(() => {
    if (revision !== saveRevision || !ownsProject()) return
    savedTabs = new Map(payload.tabs.map(tab => [tab.id, tab.root]))
  }).catch(() => {
    if (revision !== saveRevision || !ownsProject()) return
    lastKey = ''
    if (notify && useSettings.getState().agentRecovery) useUi.getState().toast(t('agent.recovery.incomplete'), 'warning')
  })
  pendingWrites.add(write)
  void write.finally(() => pendingWrites.delete(write))
  return write
}

/** Settle older asynchronous tab writes before the final checkpoint for a project switch. */
export async function checkpointAgentProject() {
  if (pendingWrites.size) await Promise.all([...pendingWrites])
  await Promise.all([flushAgentChatWrites(), flushAgentTabs('install')])
}

function schedule() {
  if (!armed || !ownsProject()) return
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
  if (installed) return
  installed = true
  useSettings.subscribe((state, previous) => {
    if (!state.agentEnabled || previous.agentEnabled || !armed || !ownsProject()) return
    if (useTabs.getState().tabs.some(tab => tab.kind === 'chat')) return
    if (timer) clearTimeout(timer)
    timer = null
    lastKey = ''
    void restoreAgentChats(false)
  })
  useTabs.subscribe((state, previous) => {
    if (state.tabs !== previous.tabs || state.activeId !== previous.activeId) schedule()
  })
}

/** Write now (window hide / close): otherwise a just-open chat tab disappears on restart */
export function flushAgentTabs(source: 'session' | 'install' = 'session') {
  if (!armed || !ownsProject()) return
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

/** All pending work must have a matching native tab and a complete, enabled local copy. */
export function agentWorkProtected() {
  return armed && ownsProject() && canRestoreAgentWork(savedTabs)
}

export function suspendAgentSession(keepWork: boolean) {
  if (timer) clearTimeout(timer)
  timer = null
  lastKey = ''
  armed = false
  keptOnClose = keepWork ? new Set(savedTabs.keys()) : new Set()
  owner = undefined
  ++saveRevision
  ++restoreRevision
  savedTabs.clear()
  detachAgentWork()
}

/** Restore only the claimed project. A late read after A → B → A must not revive old work. */
export async function restoreAgentChats(allowFocus = true) {
  const revision = ++restoreRevision
  const root = useWorkspace.getState().roots[0]
  owner = root && { id: root.id, lifetime: root.lifetime }
  keptOnClose.clear()
  armed = false
  let expectedFocus = useTabs.getState().activeId
  let expectedGroup = useTabs.getState().activeGroupId
  const current = () => revision === restoreRevision && ownsProject() && useSettings.getState().agentEnabled
  const focusUnchanged = () => allowFocus && useTabs.getState().activeId === expectedFocus &&
    useTabs.getState().activeGroupId === expectedGroup
  try {
    if (!root || !current()) return focusUnchanged()
    const saved = await api.agentTabsLoad(root.id).catch(() => null)
    if (!saved || !current()) return focusUnchanged()
    const tabs = saved.tabs.filter(tab => tab.root === root.id).slice(0, budget.agentSessionTabs())
    for (const ref of tabs) {
      clearTimeout(forgetTimers.get(ref.id))
      forgetTimers.delete(ref.id)
    }
    let recovered = 0
    const width = budget.restoreConcurrency()
    for (let i = 0; i < tabs.length && current(); i += width) {
      const batch = tabs.slice(i, i + width)
      await Promise.all(batch.map(ref => useAgent.getState().loadChat(ref.id, ref.root)))
      for (const ref of batch) {
        if (!current()) return false
        const chat = useAgent.getState().chats[ref.id]
        if (!chat || chat.id !== ref.id || chat.root !== ref.root || useAgent.getState().deletingChats[ref.id]) continue
        // Even a quick project reopen can find a cached transcript during its close grace period.
        if (restoreAgentWork(ref)) recovered++
        const owned = focusUnchanged()
        useTabs.getState().openChat(ref.id, ref.root, chat.title, true)
        if (owned && !expectedFocus) {
          expectedFocus = useTabs.getState().activeId
          expectedGroup = useTabs.getState().activeGroupId
        }
        if (ref.id === saved.active && focusUnchanged()) {
          useTabs.getState().activate(chatTabId(ref.id))
          expectedFocus = useTabs.getState().activeId
          expectedGroup = useTabs.getState().activeGroupId
        }
      }
    }
    if (recovered && current()) useUi.getState().toast(t('agent.recovery.restored', { count: recovered }), 'info')
    return focusUnchanged()
  } finally {
    if (revision === restoreRevision) {
      armed = ownsProject()
      if (armed || !root) syncSession()
      installAgentTabSync()
    }
  }
}

/** Closing a chat tab stops its process and lets its transcript settle before it leaves memory */
export function installAgentBridge() {
  agentBridge.flushBeforeInstall = async () => {
    await Promise.all([flushAgentChatWrites(), flushAgentTabs('install')])
  }
  agentBridge.restartBlocker = () => armed && ownsProject() ? restartBlocker(savedTabs) : null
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
    if (!keptOnClose.delete(chatId)) forgetAgentWork(chatId)
    // The close is authoritative even when deletion already owns the chat record.
    void api.agentMenuBarRemove(chatId, nextAgentMenuBarRevision()).catch(() => {})
    if (useAgent.getState().deletingChats[chatId]) return
    // Reopening during the transcript grace period must not revive a discarded draft or queue.
    useAgent.getState().discardUnsentWork(chatId)
    void useAgent.getState().stop(chatId)
    clearTimeout(forgetTimers.get(chatId))
    forgetTimers.set(chatId, setTimeout(() => {
      forgetTimers.delete(chatId)
      if (!useTabs.getState().tabs.some((tab) => tab.id === chatTabId(chatId))) {
        useAgent.getState().forgetChat(chatId)
      }
    }, 2000))
  }
}
