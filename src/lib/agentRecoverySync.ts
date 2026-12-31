import { create } from 'zustand'
import { t } from '../i18n'
import { useAgent } from '../store/agent'
import { useSettings } from '../store/settings'
import { useUi } from '../store/ui'
import type { AgentTabRef, AgentTabs } from './ipc'
import { selectAgentSession } from './agentSessionSelection'
import { unsentAttachmentBytes } from './agentContext'
import { budget } from './memoryBudget'
import { runRuntimeCommand } from './commandRuntime'
import {
  clearAgentWork, discardAgentWork, hasUnsentDraft, readAgentWork, writeAgentWork, type AgentRecoveryError, type ComposerRange,
} from './agentRecovery'

// The active project owns the watched set in each window.
let installed = false
let opened = new Map<string, string>()
let watched = new Map<string, string>()
const ranges = new Map<string, ComposerRange>()
const dirty = new Set<string>()
// After a manual clear, cursor movement alone must not recreate the deleted prompt.
const cleared = new Set<string>()
let timer: ReturnType<typeof setTimeout> | undefined
let warned = false

// Keep only ownership and reason. Retrying always takes a fresh snapshot of the live composer.
export type RecoveryIssue = AgentRecoveryError | 'capacity'
type RecoveryFailure = { root: string; reason: RecoveryIssue }
export const useAgentRecoveryFailures = create<ReadonlyMap<string, RecoveryFailure>>(() => new Map())

function setFailure(id: string, failure?: RecoveryFailure) {
  const failures = useAgentRecoveryFailures.getState()
  const previous = failures.get(id)
  if (previous?.root === failure?.root && previous?.reason === failure?.reason) return
  const next = new Map(failures)
  if (failure) next.set(id, failure)
  else next.delete(id)
  useAgentRecoveryFailures.setState(next, true)
}

function reportOverflow(overflow: AgentTabRef[]) {
  const failures = useAgentRecoveryFailures.getState()
  if (!overflow.length && !failures.size) return
  const next = new Map(failures)
  let alreadyFull = false
  for (const [id, failure] of failures) {
    if (failure.reason !== 'capacity') continue
    alreadyFull = true
    next.delete(id)
  }
  for (const { id, root } of overflow) next.set(id, { root, reason: 'capacity' })
  if (next.size === failures.size && overflow.every(({ id, root }) => {
    const issue = failures.get(id)
    return issue?.reason === 'capacity' && issue.root === root
  })) return
  useAgentRecoveryFailures.setState(next, true)
  if (!alreadyFull && overflow.length) {
    useUi.getState().toast(t('agent.recovery.capacity', { count: budget.agentSessionTabs() }), 'warning', {
      label: t('agent.tasks.center'), run: () => { void runRuntimeCommand('agent.tasks') },
    })
  }
}

function warn() {
  if (!warned) useUi.getState().toast(t('agent.recovery.incomplete'), 'warning')
  warned = true
}

function enabled() {
  const settings = useSettings.getState()
  return settings.agentEnabled && settings.agentRecovery
}

function mark(id: string) {
  dirty.add(id)
  // Throttle instead of restarting a debounce during continuous typing.
  timer ??= setTimeout(flushDirty, 450)
}

export function composerRange(id: string, length: number) {
  const range = ranges.get(id)
  return range && range.anchor <= length && range.head <= length ? range : undefined
}

export function rememberComposerRange(id: string, text: string, anchor: number, head: number) {
  if (!opened.has(id) || !enabled() || useAgent.getState().chatDrafts[id]?.text !== text) return
  const previous = ranges.get(id)
  if (previous?.anchor === anchor && previous.head === head) return
  ranges.set(id, { anchor, head })
  if (watched.has(id) && !cleared.has(id)) mark(id)
}

function saveCurrentWork(id: string, root: string) {
  const state = useAgent.getState()
  if (watched.get(id) !== root || cleared.has(id) || state.chats[id]?.root !== root || state.deletingChats[id]) return
  const draft = state.chatDrafts[id]
  const queue = state.queues[id] ?? []
  const hasWork = hasUnsentDraft(draft) || queue.length > 0
  const result = writeAgentWork(id, root, {
    draft, queue, selection: draft && composerRange(id, draft.text.length), paused: !!state.pausedQueues[id],
  })
  if (!hasWork) {
    setFailure(id)
    if (result !== 'saved') warn()
    return
  }
  setFailure(id, result === 'saved' ? undefined : { root, reason: result })
  return result
}

function flushDirty(notify = true) {
  clearTimeout(timer)
  timer = undefined
  if (!dirty.size || !enabled()) return
  const hadFailures = useAgentRecoveryFailures.getState().size > 0
  for (const id of dirty) {
    const root = watched.get(id)
    if (root) saveCurrentWork(id, root)
  }
  dirty.clear()
  if (notify && !hadFailures && useAgentRecoveryFailures.getState().size) {
    useUi.getState().toast(t('agent.recovery.saveFailed'), 'warning', {
      label: t('agent.tasks.center'), run: () => { void runRuntimeCommand('agent.tasks') },
    })
  }
}

/** Lifecycle flushes retry transient failures once. Typing in another chat never triggers these retries. */
export function flushAgentWork(source: 'session' | 'install' = 'session') {
  if (!enabled()) return
  for (const [id, failure] of useAgentRecoveryFailures.getState()) {
    if (failure.reason === 'storage' && watched.get(id) === failure.root) dirty.add(id)
  }
  // The installer shows its own actionable warning if the final check fails.
  flushDirty(source !== 'install')
}

/** The session flush has already retried storage errors. Include edits made during Save As. */
export function restartBlocker(savedTabs: ReadonlyMap<string, string>): 'work' | 'session' | null {
  if (!enabled()) return null
  flushDirty(false)
  if (useAgentRecoveryFailures.getState().size) return 'work'
  const state = useAgent.getState()
  for (const [id, root] of opened) {
    if (!cleared.has(id) && state.chats[id]?.root === root && hasWork(state, id) &&
        (watched.get(id) !== root || savedTabs.get(id) !== root)) return 'session'
  }
  return null
}

export function retryAgentWork(id: string, root: string) {
  const failure = useAgentRecoveryFailures.getState().get(id)
  if (!enabled() || failure?.root !== root || failure.reason === 'capacity') return
  const result = saveCurrentWork(id, root)
  if (result) dirty.delete(id)
  return result
}

function releaseCopy(id: string) {
  dirty.delete(id)
  watched.delete(id)
  setFailure(id)
  if (installed && useSettings.getState().agentRecovery && !discardAgentWork(id)) warn()
}

export function forgetAgentWork(id: string) {
  ranges.delete(id)
  opened.delete(id)
  cleared.delete(id)
  releaseCopy(id)
}

/** A project handoff releases observers, not the saved work of other projects or windows. */
export function detachAgentWork() {
  clearTimeout(timer)
  timer = undefined
  opened.clear()
  watched.clear()
  dirty.clear()
  ranges.clear()
  cleared.clear()
  warned = false
  if (useAgentRecoveryFailures.getState().size) useAgentRecoveryFailures.setState(new Map(), true)
}

export function canRestoreAgentWork(saved: ReadonlyMap<string, string>) {
  if (!enabled() || restartBlocker(saved)) return false
  const state = useAgent.getState()
  for (const [id, root] of opened) {
    if (!hasWork(state, id)) continue
    if (cleared.has(id) || saved.get(id) !== root) return false
    try {
      if (!readAgentWork(id, root)) return false
    } catch { return false }
  }
  return true
}

const CLEAR_SIGNAL = 'tide.agent.recovery.clear'
function suppressCurrentCopies() {
  clearTimeout(timer)
  timer = undefined
  dirty.clear()
  ranges.clear()
  if (useAgentRecoveryFailures.getState().size) useAgentRecoveryFailures.setState(new Map(), true)
  for (const id of opened.keys()) cleared.add(id)
  warned = false
}

export function clearSavedAgentWork() {
  suppressCurrentCopies()
  const removed = clearAgentWork()
  try {
    localStorage.setItem(CLEAR_SIGNAL, String(Date.now()))
    localStorage.removeItem(CLEAR_SIGNAL)
  } catch { return false }
  return removed
}

/** Restore before mounting the composer. An old snapshot never replaces live edits or starts a turn. */
export function restoreAgentWork({ id, root }: AgentTabRef) {
  if (!enabled()) return false
  const state = useAgent.getState()
  const chat = state.chats[id]
  if (!chat || chat.root !== root || chat.status === 'running' || state.deletingChats[id] ||
      state.interjecting[id] || state.chatDrafts[id] || state.queues[id]?.length) return false
  try {
    const work = readAgentWork(id, root)
    if (!work) return false
    const drafts = work.draft ? { ...state.chatDrafts, [id]: work.draft } : state.chatDrafts
    const queues = work.queue.length ? { ...state.queues, [id]: work.queue } : state.queues
    if (unsentAttachmentBytes(drafts, queues) > budget.agentUnsentAttachmentBytes()) {
      warn()
      return false
    }
    // Leave the existing copy intact until the first change, even after switching to lightweight mode.
    watched.set(id, root)
    if (work.selection) ranges.set(id, work.selection)
    useAgent.setState({
      chatDrafts: drafts, queues,
      // Even previously active queues require a new user gesture after restart.
      pausedQueues: work.queue.length ? { ...state.pausedQueues, [id]: true as const } : state.pausedQueues,
    })
    return true
  } catch {
    warn()
    return false
  }
}

type AgentState = ReturnType<typeof useAgent.getState>

function hasWork(state: AgentState, id: string) {
  return !!state.queues[id]?.length || hasUnsentDraft(state.chatDrafts[id])
}

/** Observe all open chats for eligibility, but checkpoint only the native session's bounded subset. */
export function watchAgentWork(tabs: AgentTabRef[], active: string | null = null, reselect?: () => void): AgentTabs {
  const all = new Map(tabs.map(tab => [tab.id, tab.root]))
  for (const [id, root] of opened) {
    if (all.get(id) !== root) forgetAgentWork(id)
  }
  opened = all
  const state = useAgent.getState()
  const pending = new Set<string>()
  if (enabled()) {
    for (const [id, root] of opened) {
      if (!cleared.has(id) && state.chats[id]?.root === root && hasWork(state, id)) pending.add(id)
    }
  }
  const { session, overflow } = selectAgentSession(tabs, active, pending, watched)
  const next = new Map(session.tabs.map(tab => [tab.id, tab.root]))
  for (const [id, root] of watched) {
    if (next.get(id) !== root) releaseCopy(id)
  }
  for (const { id } of session.tabs) {
    if (pending.has(id) && !watched.has(id)) mark(id)
  }
  watched = next
  reportOverflow(overflow)
  if (!installed) installWorkSync(reselect)
  return session
}

function installWorkSync(reselect?: () => void) {
  installed = true
  if (typeof window !== 'undefined') window.addEventListener('storage', event => {
    if (event.key === CLEAR_SIGNAL && event.newValue) suppressCurrentCopies()
  })
  useAgent.subscribe((current, previous) => {
    if (current.chatDrafts === previous.chatDrafts && current.queues === previous.queues &&
        current.pausedQueues === previous.pausedQueues) return
    if (!enabled()) return
    let priorityChanged = false
    for (const id of opened.keys()) {
      const draft = current.chatDrafts[id]
      if (draft?.text !== previous.chatDrafts[id]?.text) ranges.delete(id)
      if (draft === previous.chatDrafts[id] && current.queues[id] === previous.queues[id] &&
          current.pausedQueues[id] === previous.pausedQueues[id]) continue
      if (cleared.delete(id) || hasWork(current, id) !== hasWork(previous, id)) priorityChanged = true
      if (!watched.has(id)) continue
      mark(id)
      // Cross the launch boundary with the new queue, not a stale copy of an already-sent prompt.
      if (current.queues[id] !== previous.queues[id] ||
          (hasUnsentDraft(previous.chatDrafts[id]) && !hasUnsentDraft(draft))) queueMicrotask(flushDirty)
    }
    if (priorityChanged && opened.size > budget.agentSessionTabs()) reselect?.()
  })
  useSettings.subscribe((current, previous) => {
    if (current.agentRecovery === previous.agentRecovery && current.agentEnabled === previous.agentEnabled) return
    if (!current.agentRecovery) {
      if (!clearSavedAgentWork()) useUi.getState().toast(t('agent.recovery.clearFailed'), 'error')
    } else if (current.agentEnabled) {
      cleared.clear()
      for (const id of watched.keys()) mark(id)
    }
    if (current.agentEnabled && (opened.size > budget.agentSessionTabs() || !previous.agentEnabled)) reselect?.()
  })
}
