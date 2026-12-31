// @vitest-environment jsdom
import { useState } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAgent, type AgentChat } from '../store/agent'
import { api, type AgentTurnChanges } from '../lib/ipc'
import AgentTaskReview from './AgentTaskReview'

const { confirm, undo, update, invalidate } = vi.hoisted(() => ({
  confirm: vi.fn(), undo: vi.fn(), update: vi.fn(), invalidate: vi.fn(),
}))
vi.mock('../i18n', () => {
  const t = (key: string, params = {}) => [key, ...Object.values(params)].join(' ')
  return { t, useT: () => t }
})
vi.mock('../lib/ipc', () => ({ api: { gitTaskReview: vi.fn(), gitTurnDiff: vi.fn() }, errorText: String }))
vi.mock('../store/agent', async () => {
  const { create } = await import('zustand')
  return { useAgent: create(() => ({
    chats: {}, queues: {}, pages: {}, pageLoading: {}, deletingChats: {}, interjecting: {}, updateTaskFiles: update,
  })), readTaskPage: vi.fn() }
})
vi.mock('../store/agentVerification', async () => {
  const { create } = await import('zustand')
  return { useVerification: create(() => ({ batches: {} })), invalidateVerifications: invalidate }
})
vi.mock('../store/git', async () => {
  const { create } = await import('zustand')
  return { useGit: create(() => ({ statuses: {}, revertTaskChanges: undo })) }
})
vi.mock('../store/tabs', async () => {
  const { create } = await import('zustand')
  return { useTabs: create(() => ({ tabs: [{ id: 'chat:a', root: '/repo', kind: 'chat' }] })) }
})
vi.mock('../store/workspace', async () => {
  const { create } = await import('zustand')
  return { useWorkspace: create(() => ({ roots: [{ id: '/repo', lifetime: 1 }] })) }
})
vi.mock('../store/settings', () => ({ useSettings: (select: (s: unknown) => unknown) => select({ gitEnabled: true }) }))
vi.mock('../store/ui', () => ({ useUi: { getState: () => ({ confirm, toast: vi.fn() }) } }))
vi.mock('./AgentTaskSummaryDialog', () => ({ default: () => null }))
vi.mock('./AgentVerificationButton', () => ({ AgentVerificationButton: () => null }))
vi.mock('./FileIcon', () => ({ FileIcon: () => null }))

const changes: AgentTurnChanges = {
  snapshot: { worktree: 'start', afterWorktree: 'end', index: 'stable', afterIndex: 'stable' },
  files: ['first.ts', 'other.ts'].map(path => ({ path, status: 'M', additions: 2, deletions: 2, binary: false })),
  additions: 4, deletions: 4, truncated: false,
}
const chat: AgentChat = {
  id: 'a', v: 1, root: '/repo', title: 'Task', provider: 'codex', model: '', effort: '', sessionId: null,
  status: 'idle', createdAt: 1, updatedAt: 1, error: null,
  messages: [
    { id: 'one', at: 1, role: 'assistant', completion: 'completed', changes },
    { id: 'two', at: 2, role: 'assistant', completion: 'completed',
      changes: { ...changes, snapshot: { ...changes.snapshot, worktree: 'end', afterWorktree: 'last' } } },
  ],
}
const review = { changes, drifted: [], blocked: [], mixed: [], incomplete: false }
const patch = '@@ -1 +1 @@\n-before\n+after\n@@ -12 +12 @@\n-old\n+new'
const diff = { patch, binary: false, truncated: false }

function View() {
  const [working, setWorking] = useState(false)
  return <AgentTaskReview id="a" root="/repo" onBack={vi.fn()} onChat={vi.fn()} onClose={vi.fn()}
    working={working} setWorking={setWorking} />
}
beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  useAgent.setState({ chats: { a: chat } })
  vi.mocked(api.gitTaskReview).mockResolvedValue(review)
  vi.mocked(api.gitTurnDiff).mockResolvedValue(diff)
  confirm.mockResolvedValue(true)
  undo.mockResolvedValue('ok')
})
afterEach(() => { cleanup(); vi.resetAllMocks(); vi.unstubAllGlobals() })

it('confirms the exact preview and only restores owners inside the selected range', async () => {
  render(<View />)
  await screen.findByText('after')
  fireEvent.change(screen.getByLabelText('agent.taskDiff.from'), { target: { value: 'turn:two' } })
  await screen.findByText('after')
  const range = vi.mocked(api.gitTaskReview).mock.calls.at(-1)![1]
  expect(range.turns.map(turn => turn.snapshot.worktree)).toEqual(['end'])
  fireEvent.click(screen.getByText('agent.taskDiff.undo'))
  await waitFor(() => expect(undo).toHaveBeenCalledWith('/repo', range, changes.files[0], expect.any(Function), undefined, patch))
  expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ danger: true, confirmOnEnter: false }))
  expect(update).toHaveBeenCalledWith(chat, [{ messageId: 'two', path: 'first.ts' }], 'restore')
  expect(invalidate).toHaveBeenCalledWith('/repo')
})

it('passes zero-based hunk numbers and clears the mark without recording a full undo', async () => {
  render(<View />)
  fireEvent.click(await screen.findByLabelText('agent.taskDiff.hunk 2'))
  fireEvent.click(screen.getByText('agent.taskDiff.undoHunks 1'))
  await waitFor(() => expect(update).toHaveBeenCalledWith(chat, [{ messageId: 'two', path: 'first.ts' }], 'unmark'))
  expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('agent.taskDiff.partial') }))
  expect(undo).toHaveBeenCalledWith('/repo', expect.anything(), changes.files[0], expect.any(Function), [1], patch)
})

it('rejects a late preview and keeps externally edited files read-only', async () => {
  let resolve!: (value: typeof diff) => void
  vi.mocked(api.gitTurnDiff).mockImplementationOnce(() => new Promise(done => { resolve = done }))
  vi.mocked(api.gitTaskReview).mockResolvedValue({ ...review, drifted: ['other.ts'], blocked: ['other.ts'] })
  render(<View />)
  fireEvent.click(await screen.findByRole('button', { name: /other.ts/ }))
  await screen.findByText('after')
  await act(async () => resolve({ ...diff, patch: '@@ -1 +1 @@\n-a\n+obsolete' }))
  expect(screen.queryByText('obsolete')).toBeNull()
  expect(screen.getByText('agent.taskDiff.drift')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'agent.taskDiff.undo' }).hasAttribute('disabled')).toBe(true)
  expect(screen.queryByRole('checkbox')).toBeNull()
})

it('drops a confirmation if the chat changes while it is open', async () => {
  let resolve!: (value: boolean) => void
  confirm.mockImplementationOnce(() => new Promise(done => { resolve = done }))
  render(<View />)
  await screen.findByText('after')
  fireEvent.click(screen.getByText('agent.taskDiff.undo'))
  act(() => useAgent.setState({ chats: { a: { ...chat, status: 'running' } } }))
  await act(async () => resolve(true))
  expect(undo).not.toHaveBeenCalled()
  expect(update).not.toHaveBeenCalled()
})
