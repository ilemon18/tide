import type { AgentTurnChangeFile, AgentTurnChanges } from './ipc'
import type { AgentMessage } from '../store/agent'

export type TaskChange = {
  turn: number
  file: AgentTurnChangeFile
  snapshot?: AgentTurnChanges['snapshot']
  reverted: boolean
  reviewed: boolean
}

export type TaskFile = { path: string; history: TaskChange[]; latest?: TaskChange }

export function taskChanges(record: AgentTurnChanges | undefined, turn: number, limit?: number): TaskChange[] {
  if (!record) return []
  const undone = new Set(record.revertedPaths)
  const reviewed = new Set(record.reviewedPaths)
  const files = limit === undefined ? record.files : record.files.slice(0, limit)
  return files.map(file => ({
    turn, file, snapshot: record.stale ? undefined : record.snapshot,
    reverted: record.revertedAt != null || undone.has(file.path), reviewed: reviewed.has(file.path),
  }))
}

/** Resolve all rename sources before publishing destinations, including path swaps in one turn. */
export function groupTaskFiles(turns: { changes: TaskChange[] }[]) {
  const byPath = new Map<string, TaskFile>()
  const files: TaskFile[] = []
  for (const turn of turns) {
    const entries = turn.changes.map(change => {
      const { file } = change
      const path = file.oldPath ?? file.path
      let group = byPath.get(path)
      if (!group) {
        group = { path, history: [] }
        files.push(group)
      }
      group.history.push(change)
      if (!change.reverted) {
        group.path = file.path
        group.latest = change
      }
      return { path, group }
    })
    for (const { path } of entries) byPath.delete(path)
    for (const { group } of entries) byPath.set(group.path, group)
  }
  return files
}

/** Only the open transcript window is inspected in the status bar. Paging is explicit in the center. */
export function taskProgress(messages: AgentMessage[]) {
  let warning: AgentMessage['changeWarning']
  let attentionId: string | undefined
  let pendingEvidence = false
  let truncated = false
  let notes = 0
  let cards = 0
  const turns = messages.map((message, turn) => {
    if (message.role !== 'assistant') return { changes: [] }
    const record = message.changes
    if (message.changeWarning) {
      warning = message.changeWarning
      pendingEvidence ||= !message.changeAcknowledged
      if (!message.changeAcknowledged) attentionId = message.id
    }
    if (record && !record.revertedAt) {
      if (record.files.length || record.truncated) cards++
      truncated ||= record.truncated
      pendingEvidence ||= record.truncated && !message.changeAcknowledged
      const count = record.notes?.filter(note => !note.resolved).length ?? 0
      if (count || (record.truncated && !message.changeAcknowledged)) attentionId = message.id
      notes += count
    }
    return { changes: taskChanges(record, turn) }
  })
  const groups = groupTaskFiles(turns)
  const pending = groups.filter(group => group.latest && !group.latest.reviewed)
  return { groups, pending, truncated, notes, cards, warning, pendingEvidence, attentionId }
}
