import { create } from 'zustand'
import { t } from '../i18n'
import { useAgent } from '../store/agent'
import { useSettings } from '../store/settings'
import { useUi } from '../store/ui'
import type { AgentTabRef } from './ipc'
import { unsentAttachmentBytes } from './agentContext'
import { budget } from './memoryBudget'
import { runRuntimeCommand } from './commandRuntime'
import {
  clearAgentWork, discardAgentWork, hasUnsentDraft, readAgentWork, writeAgentWork, type AgentRecoveryError, type ComposerRange,
} from './agentRecovery'

// Installed only by primary-window session restore, after loading the saved tabs.
let installed = false
let watched = new Map<string, string>()
const ranges = new Map<string, ComposerRange>()
const dirty = new Set<string>()
// After a manual clear, cursor movement alone must not recreate the deleted prompt.
const cleared = new Set<string>()
let timer: ReturnType<typeof setTimeout> | undefined
let warned = false

// Keep only ownership and reason. Retrying always takes a fresh snapshot of the live composer.
type RecoveryFailure = { root: string; reason: AgentRecoveryError }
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
  if (!watched.has(id) || !enabled() || useAgent.getState().chatDrafts[id]?.text !== text) return
  const previous = ranges.get(id)
  if (previous?.anchor === anchor && previous.head === head) return
  ranges.set(id, { anchor, head })
  if (!cleared.has(id)) mark(id)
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
export function recoveryReadyForRestart() {
  if (!enabled()) return true
  flushDirty(false)
  return useAgentRecoveryFailures.getState().size === 0
}

export function retryAgentWork(id: string, root: string) {
  if (!enabled() || useAgentRecoveryFailures.getState().get(id)?.root !== root) return
  const result = saveCurrentWork(id, root)
  if (result) dirty.delete(id)
  return result
}

export function forgetAgentWork(id: string) {
  ranges.delete(id)
  cleared.delete(id)
  dirty.delete(id)
  watched.delete(id)
  setFailure(id)
  if (installed && useSettings.getState().agentRecovery && !discardAgentWork(id)) warn()
}

export function pruneAgentWork(saved: AgentTabRef[]) {
  if (!clearAgentWork(new Set(saved.map(tab => tab.id)))) warn()
}

export function clearSavedAgentWork() {
  clearTimeout(timer)
  timer = undefined
  dirty.clear()
  ranges.clear()
  if (useAgentRecoveryFailures.getState().size) useAgentRecoveryFailures.setState(new Map(), true)
  for (const id of watched.keys()) cleared.add(id)
  warned = false
  return clearAgentWork()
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

export function watchAgentWork(tabs: AgentTabRef[]) {
  const next = new Map(tabs.map(tab => [tab.id, tab.root]))
  for (const [id, root] of watched) {
    if (next.get(id) !== root) forgetAgentWork(id)
  }
  const state = useAgent.getState()
  for (const { id } of tabs) {
    if (enabled() && !watched.has(id) && (hasUnsentDraft(state.chatDrafts[id]) || state.queues[id]?.length)) mark(id)
  }
  watched = next
  if (installed) return
  installed = true
  useAgent.subscribe((current, previous) => {
    if (current.chatDrafts === previous.chatDrafts && current.queues === previous.queues &&
        current.pausedQueues === previous.pausedQueues) return
    if (!enabled()) return
    for (const id of watched.keys()) {
      const draft = current.chatDrafts[id]
      if (draft?.text !== previous.chatDrafts[id]?.text) ranges.delete(id)
      if (draft === previous.chatDrafts[id] && current.queues[id] === previous.queues[id] &&
          current.pausedQueues[id] === previous.pausedQueues[id]) continue
      cleared.delete(id)
      mark(id)
      // Cross the launch boundary with the new queue, not a stale copy of an already-sent prompt.
      if (current.queues[id] !== previous.queues[id] ||
          (hasUnsentDraft(previous.chatDrafts[id]) && !hasUnsentDraft(draft))) queueMicrotask(flushDirty)
    }
  })
  useSettings.subscribe((current, previous) => {
    if (current.agentRecovery === previous.agentRecovery && current.agentEnabled === previous.agentEnabled) return
    if (!current.agentRecovery) {
      if (!clearSavedAgentWork()) useUi.getState().toast(t('agent.recovery.clearFailed'), 'error')
    } else if (current.agentEnabled) {
      cleared.clear()
      for (const id of watched.keys()) mark(id)
    }
  })
}
