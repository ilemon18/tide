import type { TFunction } from '../i18n'
import type { AgentMessage, readTaskPage } from '../store/agent'
import type { AgentTurnChangeFile, AgentTurnChanges } from './ipc'
import { findPendingPlanAction, findPendingQuestion } from './agentTasks'
import { clipReplyText } from './agentReplyContext'
import { lastTurnIndex } from './agentTurnChanges'
import { verificationLabels, verificationStatus, type VerificationBatch, type VerificationRecord } from './agentVerification'
import { budget } from './memoryBudget'

export type SummarySource = {
  id: string
  root: string
  messages: AgentMessage[]
  hasEarlier: boolean
  hasLater: boolean
  interruptedId?: string
}

export type TaskChange = {
  turn: number
  file: AgentTurnChangeFile
  snapshot?: AgentTurnChanges['snapshot']
  reverted: boolean
  reviewed: boolean
}

type TaskTurn = {
  id: string
  number: number
  excerpt: string
  issue?: 'agent.tasks.question' | 'agent.tasks.plan' | 'agent.tasks.failed' | 'agent.tasks.stopped' | 'agent.tasks.interrupted'
  changes: TaskChange[]
  truncated: boolean
}

export type TaskFile = {
  path: string
  history: TaskChange[]
  latest?: TaskChange
}

function excerpt(message: AgentMessage, decision?: string) {
  // Prefer a pending decision over the last visible answer. Exclude answers supplied by the user.
  const items = message.items ?? []
  let text = decision?.trim()
  for (let i = items.length - 1; i >= 0 && !text; i--) {
    if (items[i].type !== 'text' || typeof items[i].text !== 'string' || !items[i].text.trim()) continue
    text = items[i].text
  }
  const visible = text || (typeof message.text === 'string' ? message.text : '')
  const compact = visible.slice(0, 2048).split(/^[ \t]*(?:```|~~~)/m)[0].replace(/\s+/g, ' ').trim()
  return clipReplyText(compact, 220)
}

function project(messages: AgentMessage[], interruptedId: string | undefined, remaining: { changes: number }): TaskTurn[] {
  const turns: TaskTurn[] = []
  for (const message of messages) {
    if (message.role !== 'assistant' || message.compact || lastTurnIndex([message]) < 0) continue
    const question = findPendingQuestion([message])?.item
    const plan = findPendingPlanAction([message])?.item
    const issue = question ? 'agent.tasks.question'
      : plan ? 'agent.tasks.plan'
      : message.id === interruptedId ? 'agent.tasks.interrupted'
      : message.completion === 'failed' ? 'agent.tasks.failed'
      : message.completion === 'stopped' ? 'agent.tasks.stopped' : undefined
    const record = message.changes
    const files = record?.files.slice(0, remaining.changes) ?? []
    remaining.changes -= files.length
    const undone = new Set(record?.revertedPaths)
    const reviewed = new Set(record?.reviewedPaths)
    turns.push({
      id: message.id, number: 0, excerpt: excerpt(message, question?.question || question?.header || plan?.text), issue,
      truncated: !!record && (record.truncated || files.length < record.files.length),
      changes: files.map(file => ({
        turn: 0, file, snapshot: record?.stale ? undefined : record?.snapshot,
        reverted: record?.revertedAt != null || undone.has(file.path), reviewed: reviewed.has(file.path),
      })),
    })
  }
  return turns
}

/** The live window wins. Project each adjacent page immediately, without retaining the raw transcript. */
export async function projectChatPages<T>(source: SummarySource, read: typeof readTaskPage, signal: AbortSignal,
  collect: (messages: AgentMessage[], interruptedId?: string) => T[]) {
  const { messages, id, root } = source
  const seen = new Set(messages.map(message => message.id))
  const chunks = [collect(messages, source.interruptedId)]
  let incomplete = false
  let capped = false
  for (const earlier of [false, true]) {
    let more = earlier ? source.hasEarlier : source.hasLater
    let cursor = (earlier ? messages[0] : messages.at(-1))?.id
    while (more && !signal.aborted) {
      if (chunks.length > budget.agentSummaryPages()) {
        capped = true
        break
      }
      if (!cursor) {
        incomplete = true
        break
      }
      try {
        const page = await read(id, root, earlier ? { beforeId: cursor } : { afterId: cursor })
        if (signal.aborted) return
        if (!page?.messages.length || page.messages.some(message => {
          if (!message.id || seen.has(message.id)) return true
          seen.add(message.id)
          return false
        })) {
          incomplete = true
          break
        }
        const chunk = collect(page.messages, page.interruptedId)
        if (earlier) chunks.unshift(chunk)
        else chunks.push(chunk)
        more = earlier ? page.hasEarlier : page.hasLater
        cursor = (earlier ? page.messages[0] : page.messages.at(-1))?.id
      } catch {
        incomplete = true
        break
      }
    }
  }
  if (signal.aborted) return
  return { chunks, incomplete, capped }
}

export async function loadTaskSummary(source: SummarySource, read: typeof readTaskPage, signal: AbortSignal) {
  const remaining = { changes: budget.agentSummaryChanges() }
  const pages = await projectChatPages(source, read, signal, (messages, interruptedId) => project(messages, interruptedId, remaining))
  if (!pages) return
  const { chunks, incomplete, capped } = pages
  const { id, root } = source
  const turns = chunks.flat()
  const byPath = new Map<string, TaskFile>()
  const files: TaskFile[] = []
  turns.forEach((turn, index) => {
    turn.number = index + 1
    // Resolve all rename sources before publishing destinations, including path swaps in one turn.
    const entries = turn.changes.map(change => {
      change.turn = turn.number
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
  })
  const active = files.filter(group => group.latest)
  const reviewed = active.filter(group => group.latest?.reviewed).length
  // An earlier failure may have been resolved by a later reply. Decisions stay open until answered.
  const attention = turns.filter(turn => turn.issue && (turn.issue === 'agent.tasks.question' ||
    turn.issue === 'agent.tasks.plan' || turn === turns.at(-1))).reverse()
  return { id, root, turns, attention, files, active: active.length, reviewed, incomplete,
    partial: incomplete || capped || turns.some(turn => turn.truncated) }
}

export type TaskSummary = NonNullable<Awaited<ReturnType<typeof loadTaskSummary>>>

export function taskChecks(summary: TaskSummary, batch?: VerificationBatch) {
  if (!batch || batch.chatId !== summary.id || batch.root !== summary.root) return []
  const records = new Map<string, VerificationRecord>()
  for (const record of batch.history ?? []) records.set(record.messageId, record)
  records.set(batch.messageId, batch)
  const lastChange = summary.turns.filter(turn => turn.changes.length || turn.truncated).at(-1)
  return summary.turns.flatMap(turn => {
    const record = records.get(turn.id)
    if (!record) return []
    const stale = record.stale || (lastChange?.number ?? 0) > turn.number
    const items = record.items.map(({ command, status }) => ({ command, status }))
    return [{ number: turn.number, items, status: verificationStatus({ ...record, stale }) }]
  }).reverse()
}

export function taskMetrics(summary: TaskSummary, t: TFunction) {
  return [
    [t('agent.summary.turns'), summary.turns.length],
    [t('agent.summary.files'), summary.files.length],
    [t('agent.summary.active'), summary.active],
    [t('agent.summary.undone'), summary.files.length - summary.active],
  ] as const
}

export function fileState(change: TaskChange | undefined, t: TFunction) {
  return t(!change || change.reverted ? 'agent.changes.reverted' : change.reviewed ? 'agent.review.reviewed' : 'agent.tasks.review')
}

/** Same bounded text for clipboard and explicit read-only synthesis. Give results and paths separate space. */
export function taskReport(summary: TaskSummary, checks: ReturnType<typeof taskChecks>, t: TFunction) {
  const lines = [t('agent.summary.title')]
  if (summary.partial) lines.push(t('agent.summary.partial'))
  lines.push(taskMetrics(summary, t).map(([label, count]) => label + ' ' + count).join(' · '), t('agent.summary.scope'))
  if (summary.active) lines.push(t('agent.review.progress', { reviewed: summary.reviewed, total: summary.active }))
  const turnLabel = (number: number) => t('agent.summary.turn', { number })
  const limit = budget.agentSummaryChars()
  if (summary.attention.length) lines.push(t('agent.tasks.attention') + ' · ' +
    summary.attention.slice(0, 3).map(turn => turnLabel(turn.number) + ' ' + t(turn.issue!)).join(' · '))
  const section = (title: string, rows: string[], cap: number) => {
    if (!rows.length) return
    lines.push('', title)
    for (const row of rows) {
      if (row.length + 3 > cap) {
        lines.push('…')
        break
      }
      lines.push('- ' + row)
      cap -= row.length + 3
    }
  }
  section(t('agent.summary.checks'), checks.length ? checks.map(check => [
    turnLabel(check.number), t(verificationLabels[check.status]),
    ...check.items.map(item => item.command + ' (' + t(verificationLabels[item.status]) + ')'),
  ].join(' · ')) : [t('agent.summary.noChecks')], limit * 0.2)
  section(t('agent.summary.history'), [...summary.turns].reverse().map(turn => {
    const kept = turn.changes.filter(change => !change.reverted)
    const undone = turn.changes.length - kept.length
    return [
      turnLabel(turn.number), turn.issue && t(turn.issue),
      kept.length && t('agent.review.progress', { reviewed: kept.filter(change => change.reviewed).length, total: kept.length }),
      undone && t('agent.changes.undoneSelected', { count: undone }), turn.excerpt,
    ].filter(Boolean).join(' · ')
  }), limit * 0.45)
  section(t('agent.summary.files'), summary.files.map(group => [
    group.path.replace(/[\r\n]/g, ' '), turnLabel((group.latest ?? group.history[group.history.length - 1]).turn),
    fileState(group.latest, t),
  ].join(' · ')), limit * 0.25)
  return lines.join('\n')
}
