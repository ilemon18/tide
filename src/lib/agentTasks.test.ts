import { describe, expect, it } from 'vitest'
import type { AgentChat } from '../store/agent'
import { createTaskSelector, openTask, taskNotice } from './agentTasks'

const chat = (): AgentChat => ({ v: 1, id: 'chat-test', root: '/tmp/project', title: 'test', provider: 'codex',
  model: '', effort: '', sessionId: 'session-1', messages: [{ id: 'a1', role: 'assistant', at: 1, items: [] }],
  status: 'idle', error: null, createdAt: 1, updatedAt: 1 })
const page = () => ({ header: chat(), messages: chat().messages, hasEarlier: false, hasLater: false,
  total: 1, hasPendingQuestion: false, hasUnhandledPlanAction: false, pendingMessageId: null })

describe('open task summaries', () => {
  it('only surfaces owned tabs and keeps the same list during streaming text deltas', () => {
    const live: AgentChat = { ...chat(), status: 'running', activeRunId: 'run' }
    const select = createTaskSelector([{ root: live.root, id: live.id }])
    const state = { chats: { [live.id]: live, other: chat() }, running: { [live.id]: 123 },
      pages: {}, queues: {}, chatDrafts: {}, deletingChats: {} }
    const rows = select(state)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ stage: 'running', startedAt: 123 })
    const next = { ...live, messages: [{ ...live.messages[0], text: 'delta' }] }
    expect(select({ ...state, chats: { [live.id]: next } })).toBe(rows)
    expect(select({ ...state, deletingChats: { [live.id]: true } })).toHaveLength(0)
    expect(select({ ...state, chats: { [live.id]: { ...next, root: '/other' } } })).toHaveLength(0)
    expect(select({ ...state, chats: {} })).toHaveLength(0)
    expect(openTask({ ...chat(), messages: [] }, undefined, undefined, 0)).toBeNull()
    expect(openTask({ ...chat(), messages: [] }, undefined, undefined, 2)?.queued).toBe(2)
  })

  it('tracks draft presence on owned tabs without retaining text or invalidating the list while typing', () => {
    const empty = { ...chat(), messages: [] }
    const select = createTaskSelector([{ id: empty.id, root: empty.root }])
    const state = { chats: { [empty.id]: empty }, running: {}, pages: {}, queues: {}, deletingChats: {} }
    const read = (text: string) => select({ ...state, chatDrafts: {
      [empty.id]: { text, mentions: [] }, other: { text: 'Closed', mentions: [] },
    } })
    expect(read('')).toHaveLength(0)
    const rows = read('Private draft')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ id: empty.id, stage: 'idle', hasDraft: true })
    expect(JSON.stringify(rows)).not.toContain('Private draft')
    expect(read('Updated draft')).toBe(rows)
    expect(select({ ...state, chatDrafts: { [empty.id]: { text: '', mentions: [], command: 'plan' } } })).toBe(rows)
    expect(read('')).toHaveLength(0)
  })

  it('distinguishes an interrupted reply from a stop without overriding off-page decisions or sending alerts', () => {
    const cancelled: AgentChat = { ...chat(), status: 'cancelled' }
    const restored = { ...page(), header: { ...chat(), status: 'running' } }
    const task = openTask(cancelled, restored, undefined, 0)!
    expect(task).toMatchObject({ stage: 'stopped', interrupted: true, messageId: 'a1' })
    expect(taskNotice(undefined, task)).toBeUndefined()
    expect(openTask(cancelled, { ...restored, hasLater: true }, undefined, 0)?.interrupted).toBe(false)
    expect(openTask(cancelled, page(), undefined, 0)?.interrupted).toBe(false)
    const pending = openTask(cancelled, { ...restored, hasUnhandledPlanAction: true, pendingMessageId: 'plan' }, undefined, 0)
    expect(pending).toMatchObject({ stage: 'waiting', waitingFor: 'plan', messageId: 'plan' })
    expect(pending?.interrupted).toBeFalsy()
  })

  it('recognizes only active permissions, complete questions and unresolved plans, including off-page targets', () => {
    const gate = (runId: string): AgentChat => ({
      ...chat(), status: 'running', activeRunId: 'run', messages: [{ ...chat().messages[0],
        items: [{ type: 'permission', text: '', id: 'p', permissionState: 'pending', runId }] }],
    })
    const live = openTask(gate('old'), undefined, 100, 0)!
    const waiting = openTask(gate('run'), undefined, 100, 0)!
    expect(live.stage).toBe('running')
    expect(waiting).toMatchObject({ stage: 'waiting', waitingFor: 'approval', messageId: 'a1' })
    expect(taskNotice(live, waiting)).toBe('waiting')
    expect(taskNotice(waiting, waiting)).toBeUndefined()
    const reply = chat()
    reply.messages[0].items = [{ id: 'q', text: '', type: 'question', complete: false }]
    expect(openTask(reply, undefined, undefined, 0)?.stage).not.toBe('waiting')
    reply.messages[0].items[0].complete = true
    expect(openTask(reply, undefined, undefined, 0)).toMatchObject({ stage: 'waiting', waitingFor: 'question', messageId: 'a1', planDecision: false })
    reply.messages[0].planning = true
    expect(openTask(reply, undefined, undefined, 0)?.planDecision).toBe(true)
    reply.messages[0].planning = false
    reply.messages[0].items = [{ id: 'p', text: '', type: 'plan', resolved: false }]
    expect(openTask(reply, undefined, undefined, 0)).toMatchObject({ stage: 'waiting', waitingFor: 'plan', planDecision: true })
    const earlier = { ...page(), hasLater: true, hasPendingQuestion: true, pendingMessageId: 'question' }
    expect(openTask(reply, earlier, undefined, 0)).toMatchObject({ stage: 'waiting', waitingFor: 'question', messageId: 'question' })
    expect(openTask(chat(), { ...page(), hasLater: true }, undefined, 0)).toBeNull()
  })

  it('does not replay notifications on restore, review, cancellation or during queued handoff', () => {
    const live = openTask({ ...chat(), status: 'running' }, undefined, 100, 0)!
    const done = openTask(chat(), undefined, undefined, 0)!
    const review = { ...done, stage: 'review' as const }
    expect(taskNotice(undefined, done)).toBeUndefined()
    expect(taskNotice(review, done)).toBeUndefined()
    expect(taskNotice(live, { ...done, stage: 'stopped' })).toBeUndefined()
    expect(taskNotice(live, { ...done, queued: 1 })).toBeUndefined()
    expect(taskNotice(live, { ...done, root: '/other' })).toBeUndefined()
    expect(taskNotice(live, done)).toBe('completed')
    expect(taskNotice(live, review)).toBe('review')
    expect(taskNotice(live, { ...done, stage: 'failed' })).toBe('failed')
  })
})
