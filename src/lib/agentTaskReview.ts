import type { AgentChat } from '../store/agent'
import type { GitTaskPoint, GitTaskRange } from './ipc'
import type { TaskSummary } from './agentTaskSummary'
import { groupTaskFiles, taskProgress } from './agentTaskFiles'
import { budget } from './memoryBudget'

export type TaskCheckpoint = { name: string; afterId: string; point: GitTaskPoint }
export const MAX_TASK_CHECKPOINTS = budget.agentTaskCheckpoints()
export const MAX_CHECKPOINT_NAME = budget.agentCheckpointName()

/** References only. No file contents, prompts or patch text in the header. */
export function readTaskCheckpoints(raw: unknown): TaskCheckpoint[] | undefined {
  if (!Array.isArray(raw)) return
  const oid = (id: unknown): id is string => typeof id === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(id)
  const names = new Set<string>()
  const result: TaskCheckpoint[] = []
  for (const item of raw.slice(0, MAX_TASK_CHECKPOINTS)) {
    const name = item?.name
    const afterId = item?.afterId
    const snapshot = item?.point?.snapshot
    const head = item?.point?.head
    if (typeof name !== 'string' || !name.trim() || name.length > MAX_CHECKPOINT_NAME || names.has(name) ||
      typeof afterId !== 'string' || !afterId || afterId.length > 256 ||
      !oid(snapshot?.worktree) || (snapshot.index != null && !oid(snapshot.index)) || (head != null && !oid(head))) continue
    names.add(name)
    result.push({ name, afterId, point: { snapshot: { worktree: snapshot.worktree, index: snapshot.index }, head } })
  }
  return result
}

export function reviewRange(summary: TaskSummary, start: string, checkpoints: TaskCheckpoint[]) {
  const point = checkpoints.find(entry => 'point:' + entry.name === start)
  const at = !start ? 0 : summary.turns.findIndex(turn => turn.id === (point?.afterId ?? start.slice(5)))
  // Never fall back to an earlier baseline when the selected page or checkpoint is gone.
  if (at < 0 || (start && !point && (!start.startsWith('turn:') || !summary.turns[at].baseline))) return
  const turns = summary.turns.slice(at + (point ? 1 : 0))
  const range: GitTaskRange = {
    checkpoint: point?.point,
    incomplete: summary.incomplete || summary.capped || turns.some(turn => turn.truncated || turn.warning || turn.issue === 'agent.tasks.interrupted'),
    turns: turns.flatMap(turn => {
      const baseline = turn.baseline
      if (!baseline) return []
      const files = turn.changes.map(item => item.file)
      return [{ ...baseline, truncated: turn.truncated, files, additions: 0, deletions: 0 }]
    }),
  }
  const groups = groupTaskFiles(turns)
  const warning = turns.find(turn => turn.warning)?.warning
  return { range, groups, point, warning }
}

export type TaskFileOwner = { messageId: string; path: string }

/** A manual workspace review acknowledges evidence gaps without clearing any restore guard. */
export function acknowledgeTask(chat: AgentChat) {
  const { pending, pendingEvidence } = taskProgress(chat.messages)
  if (!pending.length && !pendingEvidence) return
  const byTurn = new Map<number, string[]>()
  for (const { latest } of pending) {
    if (!latest) continue
    const paths = byTurn.get(latest.turn) ?? []
    paths.push(latest.file.path)
    byTurn.set(latest.turn, paths)
  }
  const messages = chat.messages.map((message, index) => {
    const record = message.changes
    const paths = byTurn.get(index)
    const gap = message.changeWarning || record?.truncated
    if (message.role !== 'assistant' || (!paths && (!gap || message.changeAcknowledged))) return message
    const changes = paths && record ? { ...record, reviewedPaths: [...(record.reviewedPaths ?? []), ...paths] } : record
    return { ...message, changes, ...(gap ? { changeAcknowledged: true } : {}) }
  })
  return { ...chat, messages }
}

/** Include the full rename chain for an undo. Never mark an unrelated reuse of the old name. */
export function taskOwners(summary: TaskSummary, group: TaskSummary['files'][number] | undefined) {
  return group?.history.flatMap(change => change.reverted ? [] : [{
    messageId: summary.turns[change.turn - 1].id, path: change.file.path,
  }]) ?? []
}

/** The caller pins the exact chat and the changed paths. Only metadata on these cards may change. */
export function updateTaskFiles(chat: AgentChat, targets: TaskFileOwner[], action: 'mark' | 'unmark' | 'restore') {
  if (!targets.length) return
  const byId = new Map(targets.map(row => [row.messageId, row.path]))
  if (byId.size !== targets.length) return
  const messages = chat.messages.map(message => {
    const path = byId.get(message.id)
    const record = message.changes
    if (!path || !record || message.role !== 'assistant' || message.changeWarning ||
        record.stale || !record.snapshot.afterWorktree || record.truncated || record.revertedAt ||
        record.revertedPaths?.includes(path) || !record.files.some(file => file.path === path)) return message
    byId.delete(message.id)
    const reviewed = new Set(record.reviewedPaths)
    if (action === 'mark') reviewed.add(path)
    else reviewed.delete(path)
    const changes = { ...record, reviewedPaths: [...reviewed] }
    if (action === 'restore') {
      changes.revertedPaths = [...(record.revertedPaths ?? []), path]
      if (changes.revertedPaths.length === record.files.length) changes.revertedAt = Date.now()
    }
    return { ...message, changes }
  })
  if (!byId.size) return { ...chat, messages }
}
