import { expect, it, vi } from 'vitest'
import type { AgentMessage, readTaskPage } from '../store/agent'
import type { AgentTurnChangeFile, AgentTurnChanges } from './ipc'
import type { VerificationBatch } from './agentVerification'
import { budget } from './memoryBudget'
import { loadTaskSummary, taskChecks, taskReport, type SummarySource } from './agentTaskSummary'
import { readTaskCheckpoints, reviewRange, taskOwners } from './agentTaskReview'

const file = (path: string, oldPath?: string): AgentTurnChangeFile => ({
  path, oldPath, status: oldPath ? 'R' : 'M', additions: 2, deletions: 1, binary: false,
})
const reply = (id: string, files: AgentTurnChangeFile[] = [], patch: Partial<AgentTurnChanges> = {}): AgentMessage => ({
  id, role: 'assistant', at: 1, completion: 'completed', text: 'Result ' + id,
  changes: { snapshot: { worktree: id, afterWorktree: id + '-after' }, files, additions: 2, deletions: 1, truncated: false, ...patch },
})
const source = (messages: AgentMessage[]): SummarySource => ({
  root: '/repo', id: 'chat', messages, hasEarlier: false, hasLater: false,
})
const load = async (messages: AgentMessage[]) =>
  (await loadTaskSummary(source(messages), vi.fn(), new AbortController().signal))!
const label = (key: string, params?: Record<string, string | number>) => key + (params?.number ?? '')

it('combines repeated edits and rename chains, retaining per-turn diffs and the last surviving review', async () => {
  const first = reply('one', [file('a'), file('other')], { reviewedPaths: ['a'], revertedPaths: ['other'] })
  const summary = await load([
    first, reply('two', [file('b', 'a')]), reply('three', [file('c', 'b')], { reviewedPaths: ['c'] }),
    reply('four', [file('c')], { revertedAt: 9 }),
  ])
  expect(summary).toMatchObject({ active: 1, reviewed: 1, partial: false })
  expect(summary.files.map(item => item.path)).toEqual(['c', 'other'])
  expect(summary.files[0].latest?.turn).toBe(3)
  expect(summary.files[0].history.map(row => row.snapshot?.worktree)).toEqual(['one', 'two', 'three', 'four'])
  expect(summary.files[1].latest).toBeUndefined()
  expect(first.changes!.files[0].path).toBe('a')
  expect((await load([first, reply('edit', [file('a')])])).reviewed).toBe(0)
})

it('does not move an undone rename, merge a reused path, or lose either side of a swap', async () => {
  const summary = await load([
    reply('a', [file('a')]), reply('b', [file('b', 'a')], { revertedPaths: ['b'] }),
    reply('c', [file('a'), file('b')]), reply('d', [file('b', 'a'), file('a', 'b')]),
  ])
  expect(summary.files.map(group => [group.path, group.history.length])).toEqual([['b', 4], ['a', 2]])
  const reused = await load([reply('a', [file('a')]), reply('b', [file('b', 'a')]), reply('c', [file('a')])])
  expect(reused.files.map(group => group.path)).toEqual(['b', 'a'])
})

it('compares from a turn or strictly after a checkpoint, preserving original rename owners', async () => {
  const summary = await load([
    { ...reply('before', [file('other')]), changeWarning: 'overlap' },
    reply('one', [file('a')]), reply('two', [file('b', 'a')]),
    reply('three', [file('a')]), reply('four', [file('b')], { revertedAt: 9 }),
  ])
  const point = { snapshot: { worktree: 'a'.repeat(40), index: 'b'.repeat(40) }, head: 'c'.repeat(40) }
  const saved = { name: 'Base', afterId: 'before', point }
  const points = readTaskCheckpoints([
    { ...saved, point: { snapshot: { worktree: 'HEAD' } } },
    { ...saved, point: { ...point, patch: 'private text' } }, saved,
  ])!
  expect(points).toEqual([saved])
  expect(reviewRange(summary, '', points)).toMatchObject({ warning: 'overlap', range: { incomplete: true } })
  const selected = reviewRange(summary, 'point:Base', points)!
  expect(selected.range.checkpoint).toEqual(point)
  expect(selected.range.incomplete).toBe(false)
  expect(selected.range.turns.map(turn => turn.snapshot.worktree)).toEqual(['one', 'two', 'three', 'four'])
  expect(taskOwners(summary, selected.groups[0])).toEqual([
    { messageId: 'one', path: 'a' }, { messageId: 'two', path: 'b' },
  ])
  expect(reviewRange(summary, 'turn:two', points)?.range.turns[0].snapshot.worktree).toBe('two')
  expect(reviewRange(summary, 'point:Base', [{ ...saved, afterId: 'gone' }])).toBeUndefined()
  expect(reviewRange(summary, 'point:deleted', points)).toBeUndefined()
  expect(reviewRange({ ...summary, capped: true }, 'turn:two', points)?.range.incomplete).toBe(true)
})

it('reads both sides of a live window in order, skips compaction and local notices, and keeps pending decisions', async () => {
  const read = vi.fn<typeof readTaskPage>()
    .mockResolvedValueOnce({ messages: [reply('last')], hasEarlier: true, hasLater: false })
    .mockResolvedValueOnce({ messages: [{ ...reply('first'), items: [{ id: 'q', type: 'question', text: 'Choose' }] }],
      hasEarlier: false, hasLater: true })
  const live = source([
    { id: 'user', role: 'user', at: 0, text: 'request' }, { ...reply('compact'), compact: true }, reply('now'),
    { role: 'assistant', id: 'notice', at: 1, items: [{ id: 'n', type: 'notice', text: 'status' }] },
  ])
  const result = await loadTaskSummary({ ...live, hasEarlier: true, hasLater: true }, read, new AbortController().signal)
  expect(read.mock.calls.map(call => call[2])).toEqual([{ afterId: 'notice' }, { beforeId: 'user' }])
  expect(result?.turns.map(turn => turn.id)).toEqual(['first', 'now', 'last'])
  expect(result?.attention.map(turn => turn.issue)).toEqual(['agent.tasks.question'])
  expect(result?.partial).toBe(false)
  expect(live.messages).toHaveLength(4)
})

it('surfaces an interrupted final turn even when the reader is on an earlier page', async () => {
  const read = vi.fn<typeof readTaskPage>().mockResolvedValue({
    messages: [{ ...reply('last'), completion: undefined }], hasEarlier: true, hasLater: false, interruptedId: 'last',
  })
  const initial = { ...source([{ ...reply('first'), completion: 'failed' }]), hasLater: true }
  const summary = await loadTaskSummary(initial, read, new AbortController().signal)
  expect(summary?.attention.map(turn => turn.issue)).toEqual(['agent.tasks.interrupted'])
  expect(summary?.turns[0].issue).toBe('agent.tasks.failed')
})

it('stops on duplicate or missing pages, and drops a late response after closing', async () => {
  const read = vi.fn<typeof readTaskPage>()
    .mockResolvedValueOnce({ messages: [reply('current')], hasEarlier: true, hasLater: true })
    .mockRejectedValueOnce(new Error('missing'))
  const current = { ...source([reply('current')]), hasEarlier: true, hasLater: true }
  const result = await loadTaskSummary(current, read, new AbortController().signal)
  expect(result?.partial).toBe(true)
  expect(result?.turns).toHaveLength(1)
  const abort = new AbortController()
  const pending = loadTaskSummary(current, read.mockResolvedValue(null), abort.signal)
  abort.abort()
  expect(await pending).toBeUndefined()
  expect(read).toHaveBeenCalledTimes(3)
})

it('reports partial coverage, scopes checks by chat and turn, and excludes prompts, logs, tools and reasoning', async () => {
  const summary = await load([
    { id: 'user', role: 'user', at: 0, text: 'private question' },
    { ...reply('one', [file('x')]), items: [
      { id: 't', type: 'thinking', text: 'private thinking' },
      { id: 'o', type: 'tool-output', text: 'private tool output' },
      { id: 'r', type: 'text', text: 'Shipped feature' },
    ] },
    { ...reply('two', [file('y')], { truncated: true, stale: true }), completion: 'failed' },
  ])
  const batch: VerificationBatch = {
    chatId: 'chat', root: '/repo', messageId: 'two', id: 'id', stale: false, stopping: false,
    items: [{ command: 'pnpm test', status: 'failed', output: 'private test output' }],
    history: [{ messageId: 'one', stale: false, items: [{ command: 'cargo check', status: 'passed' }] }],
  }
  expect(taskChecks(summary, { ...batch, root: '/other' })).toEqual([])
  expect(taskChecks(summary, { ...batch, chatId: 'other' })).toEqual([])
  expect(taskChecks(summary, { ...batch, messageId: 'missing', history: [] })).toEqual([])
  const checks = taskChecks(summary, batch)
  expect(checks.map(check => [check.number, check.status])).toEqual([[2, 'failed'], [1, 'stale']])
  expect(summary.files[1].latest?.snapshot).toBeUndefined()
  const report = taskReport(summary, checks, label)
  expect(report).toContain('agent.summary.partial')
  expect(report).toContain('agent.tasks.failed')
  expect(report).toContain('Shipped feature')
  expect(report).toContain('pnpm test')
  expect(report).not.toContain('private')
})

it('bounds long reports and keeps whole Unicode characters in excerpts', async () => {
  const summary = await load(Array.from({ length: 150 }, (_, index) =>
    ({ ...reply(String(index), [file('long-name-'.repeat(12) + index)]), text: '🌊'.repeat(300) })))
  const report = taskReport(summary, [], label)
  expect(summary.turns[0].excerpt).toBe('🌊'.repeat(220) + '…')
  expect(report.length).toBeLessThanOrEqual(budget.agentSummaryChars())
  expect(report).toContain('agent.summary.turn150')
})
