import { shallow } from 'zustand/shallow'
import type { AgentChat, AgentMessage, AgentItem, useAgent } from '../store/agent'
import { hasUnsentDraft, interruptedTurn } from './agentRecovery'
import { lastTurnIndex, latestChangeMessage } from './agentTurnChanges'
import { taskProgress } from './agentTaskFiles'
import type { AgentChatPage, AgentTaskStage } from './ipc'

export const taskStages = {
  running: { label: 'agent.tasks.running', color: 'text-accent' },
  waiting: { label: 'agent.tasks.waiting', color: 'text-warning' },
  review: { label: 'agent.tasks.review', color: 'text-warning' },
  completed: { label: 'agent.tasks.completed', color: 'text-success' },
  failed: { label: 'agent.tasks.failed', color: 'text-danger' },
  stopped: { label: 'agent.tasks.stopped', color: 'text-muted' },
  idle: { label: 'agent.tasks.idle', color: 'text-muted' },
} as const satisfies Record<AgentTaskStage, { label: string; color: string }>

export type PendingQuestion = { message: AgentMessage; item: AgentItem }

/** Scan the whole transcript: a notice or later assistant item must not hide an unanswered question. */
export function findPendingQuestion(messages: AgentMessage[]): PendingQuestion | null {
  for (let messageIndex = messages.length - 1; messageIndex >= 0; messageIndex -= 1) {
    const message = messages[messageIndex]
    if (message.role !== 'assistant') continue
    const items = message.items ?? []
    for (let itemIndex = items.length - 1; itemIndex >= 0; itemIndex -= 1) {
      const item = items[itemIndex]
      // A question item is streamed before the provider's final turn event. Keep it out of
      // the pending gate until that turn completes; legacy records without `complete` remain
      // actionable for backwards compatibility.
      if (item.type === 'question' && item.complete !== false && !item.answer?.trim()) return { message, item }
    }
  }
  return null
}

export type PendingPlanAction = { message: AgentMessage; item: AgentItem }

/** Find unresolved plan action in the transcript. */
export function findPendingPlanAction(messages: AgentMessage[]): PendingPlanAction | null {
  for (let messageIndex = messages.length - 1; messageIndex >= 0; messageIndex -= 1) {
    const message = messages[messageIndex]
    if (message.role !== 'assistant') continue
    const items = message.items ?? []
    for (let itemIndex = items.length - 1; itemIndex >= 0; itemIndex -= 1) {
      const item = items[itemIndex]
      if (item.type === 'plan' && (!item.resolved || item.actionState === 'launching')) return { message, item }
    }
  }
  return null
}

export function hasPendingApproval(chat: AgentChat): boolean {
  return chat.status === 'running' && !!chat.activeRunId && !!chat.messages.at(-1)?.items?.some(item =>
    item.type === 'permission' && item.runId === chat.activeRunId && item.permissionState === 'pending')
}

export type OpenTask = {
  id: string
  root: string
  title: string
  provider: string
  stage: AgentTaskStage
  waitingFor?: 'approval' | 'question' | 'plan'
  planDecision?: boolean
  interrupted?: boolean
  hasDraft: boolean
  queued: number
  startedAt?: number
  durationMs?: number
  messageId?: string
  changeMessageId?: string
  reviewAllMessageId?: string
  changeWarning?: AgentMessage['changeWarning']
  pendingEvidence?: boolean
  notes?: number
  hasHistory?: boolean
  files: number
  remaining: number
  truncated: boolean
}

export function openTask(chat: AgentChat, page: AgentChatPage | undefined, startedAt: number | undefined, queued: number, hasDraft = false): OpenTask | null {
  const { id, root, title, provider, messages } = chat
  const base = { id, root, title, provider, queued, hasDraft, files: 0, remaining: 0, truncated: false }
  if (chat.status === 'running') {
    const last = messages.at(-1)
    const approval = hasPendingApproval(chat)
    return { ...base, startedAt: startedAt ?? last?.at, stage: approval ? 'waiting' : 'running',
      waitingFor: approval ? 'approval' : undefined, messageId: last?.id }
  }

  const pending = findPendingQuestion(messages) ??
    (page?.hasPendingQuestion ? null : findPendingPlanAction(messages))
  if (pending || page?.hasPendingQuestion || page?.hasUnhandledPlanAction) {
    const question = pending?.item.type === 'question' || page?.hasPendingQuestion
    return { ...base, stage: 'waiting', durationMs: pending?.message.durationMs,
      planDecision: !question || (pending?.message.planning ?? chat.planning) === true,
      waitingFor: question ? 'question' : 'plan',
      messageId: pending?.message.id ?? page?.pendingMessageId ?? undefined }
  }
  // Browsing an earlier result must never promote it to the current turn.
  const last = page?.hasLater ? undefined : messages[lastTurnIndex(messages)]
  const owner = last?.role === 'assistant' ? latestChangeMessage(messages) : undefined
  const changes = owner?.changes
  const { groups, pending: outstanding, truncated, notes, cards, warning, pendingEvidence, attentionId } = taskProgress(last ? messages : [])
  const files = groups.length
  const remaining = outstanding.length
  const target = outstanding.at(-1)?.latest
  const targetId = target && messages[target.turn]?.id
  const stage = chat.status === 'error' || last?.completion === 'failed' ? 'failed'
    : chat.status === 'cancelled' || last?.completion === 'stopped' ? 'stopped'
    : remaining || pendingEvidence || notes ? 'review'
    : last?.role === 'assistant' ? 'completed' : 'idle'
  if (stage === 'idle' && !queued && !hasDraft) return null
  const interrupted = interruptedTurn(chat, page)
  return { ...base, stage, files, remaining, truncated, durationMs: last?.durationMs,
    interrupted: !!interrupted, notes, changeWarning: warning, pendingEvidence, hasHistory: !!page?.hasEarlier,
    reviewAllMessageId: remaining && targetId === owner?.id && cards === 1 && !warning && !page?.hasEarlier && stage === 'review' && !interrupted && !queued && !truncated &&
      changes?.snapshot.afterWorktree && !changes.stale ? owner?.id : undefined,
    changeMessageId: changes?.files.length && !changes.revertedAt ? owner?.id : undefined,
    messageId: interrupted?.id ?? (stage === 'review' ? targetId ?? attentionId ?? owner?.id : last?.id) }
}

type TaskState = Pick<ReturnType<typeof useAgent.getState>, 'chats' | 'running' | 'queues' | 'chatDrafts' | 'pages' | 'deletingChats'>

/** A streaming delta only inspects the live reply. Reuse the list when no displayed field changed. */
export function createTaskSelector(tabs: { id: string; root: string }[]) {
  const entries = tabs.map(({ id, root }) => {
    let previous: AgentChat | undefined
    let page: AgentChatPage | undefined
    let start: number | undefined
    let queued = 0
    let hasDraft = false
    let row: OpenTask | null = null
    return (state: TaskState) => {
      const chat = state.chats[id]
      if (!chat || chat.root !== root || state.deletingChats[id]) {
        previous = undefined
        page = undefined
        row = null
        return null
      }
      const count = state.queues[id]?.length ?? 0
      // Typing must not rescan the transcript or expose draft text in task summaries.
      const draft = hasUnsentDraft(state.chatDrafts[id])
      if (chat !== previous || page !== state.pages[id] || start !== state.running[id] || queued !== count || hasDraft !== draft) {
        previous = chat
        page = state.pages[id]
        start = state.running[id]
        queued = count
        hasDraft = draft
        const next = openTask(chat, page, start, queued, hasDraft)
        if (!shallow(row, next)) row = next
      }
      return row
    }
  })
  let rows: OpenTask[] = []
  let snapshot: TaskState | undefined
  return (state: TaskState) => {
    if (state === snapshot) return rows
    snapshot = state
    let count = 0
    let next: OpenTask[] | undefined
    for (const read of entries) {
      const row = read(state)
      if (!row) continue
      if (!next && rows[count] !== row) next = rows.slice(0, count)
      next?.push(row)
      count++
    }
    if (next) rows = next
    else if (count < rows.length) rows = rows.slice(0, count)
    return rows
  }
}

/** Observe only transitions from a live run. Restored, edited or re-reviewed rows never notify. */
export function taskNotice(before: OpenTask | undefined, after: OpenTask) {
  if (!before || before.startedAt == null || before.root !== after.root || before.id !== after.id) return
  if (after.stage === 'waiting' && (before.stage !== 'waiting' || after.startedAt !== before.startedAt)) return 'waiting'
  if (after.stage === 'failed') return 'failed'
  if (after.stage === 'review' || (after.stage === 'completed' && !after.queued)) return after.stage
}
