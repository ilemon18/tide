import { t } from '../i18n'
import { useAgent } from '../store/agent'
import { useSettings } from '../store/settings'
import { useUi } from '../store/ui'
import type { AgentTabRef } from './ipc'
import { unsentAttachmentBytes } from './agentContext'
import { budget } from './memoryBudget'
import {
  clearAgentWork, discardAgentWork, hasUnsentDraft, readAgentWork, writeAgentWork, type ComposerRange,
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
  timer ??= setTimeout(flushAgentWork, 450)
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

export function flushAgentWork() {
  clearTimeout(timer)
  timer = undefined
  if (!dirty.size || !enabled()) return
  const state = useAgent.getState()
  for (const id of dirty) {
    const root = watched.get(id)
    if (!root || state.chats[id]?.root !== root || state.deletingChats[id]) continue
    const draft = state.chatDrafts[id]
    const queue = state.queues[id] ?? []
    if (!writeAgentWork(id, root, {
      draft, queue, selection: draft && composerRange(id, draft.text.length), paused: !!state.pausedQueues[id],
    })) warn()
  }
  dirty.clear()
}

export function forgetAgentWork(id: string) {
  ranges.delete(id)
  cleared.delete(id)
  dirty.delete(id)
  watched.delete(id)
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
          (hasUnsentDraft(previous.chatDrafts[id]) && !hasUnsentDraft(draft))) queueMicrotask(flushAgentWork)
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
