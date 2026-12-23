// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAgent, type AgentChat } from '../store/agent'
import { useSettings } from '../store/settings'
import { useVerification, invalidateVerifications } from '../store/agentVerification'
import { useTabs } from '../store/tabs'
import { useUi } from '../store/ui'
import { api } from '../lib/ipc'
import AgentTaskCenter from './AgentTaskCenter'
import { Toasts } from './Toasts'

vi.mock('../store/agent', async () => {
  const { create } = await import('zustand')
  return {
    useAgent: create(() => ({
      chats: {}, queues: {}, pausedQueues: {}, running: {}, pages: {}, deletingChats: {}, resumeChat: vi.fn().mockResolvedValue(true),
    })),
  }
})
vi.mock('../store/tabs', async () => {
  const { create } = await import('zustand')
  return { useTabs: create(() => ({
    activeId: null,
    tabs: [{ id: 'chat:a', root: '/repo', kind: 'chat' }, { id: 'chat:b', root: '/other', kind: 'chat' }],
  })) }
})
vi.mock('../store/settings', async () => {
  const { create } = await import('zustand')
  return { useSettings: create(() => ({ agentEnabled: true, agentTaskAlerts: true, agentHistoryEnabled: true })) }
})
vi.mock('../store/workspace', async () => {
  const { create } = await import('zustand')
  return { useWorkspace: create(() => ({ activeRootId: '/repo',
    roots: [{ id: '/repo', name: 'Project A' }, { id: '/other', name: 'Project B' }],
  })) }
})
vi.mock('../lib/ipc', () => ({ api: { requestTaskAttention: vi.fn().mockResolvedValue(undefined), agentVerifyStop: vi.fn().mockResolvedValue(true) } }))
vi.mock('../i18n', () => {
  const t = (key: string, params = {}) => [key, ...Object.values(params)].join(' ')
  return { t, useT: () => t }
})

const chat = (id = 'a'): AgentChat => ({
  id, v: 1, root: id === 'a' ? '/repo' : '/other', title: 'Task ' + id,
  provider: 'codex', model: '', effort: '', sessionId: null, status: 'running', activeRunId: 'run',
  createdAt: 1000, updatedAt: 1000, error: null,
  messages: [{ id: 'reply-' + id, at: 1000, role: 'assistant' }],
})
let hidden = false
const open = () => fireEvent.click(screen.getByRole('button', { name: /agent.tasks.center/ }))

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(5000)
  vi.clearAllMocks()
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  hidden = false
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => hidden ? 'hidden' : 'visible')
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden)
  useSettings.setState({ agentTaskAlerts: true, agentHistoryEnabled: true })
  useAgent.setState({ chats: { a: chat() }, running: { a: 1000 }, queues: {}, pausedQueues: {} })
  useTabs.setState({ activeId: null })
  useVerification.setState({ batches: {} })
})

afterEach(() => {
  cleanup()
  const ui = useUi.getState()
  ui.toasts.forEach(toast => ui.dismissToast(toast.id))
  ui.closeHistory()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('orders approvals first across projects, updates elapsed time only in the dialog and jumps directly', () => {
  const b = chat('b')
  b.messages[0].items = [{ type: 'permission', id: 'p', text: '', runId: 'run', permissionState: 'pending' }]
  useAgent.setState({ chats: { a: chat(), b } })
  render(<AgentTaskCenter />)
  expect(screen.getByRole('button', { name: /agent.tasks.waiting 1.*agent.tasks.running 1/ }).textContent).toBe('2')
  expect(useUi.getState().toasts).toHaveLength(0)
  open()
  const rows = screen.getAllByRole('button', { name: /Task [ab]/ })
  expect(rows[0].textContent).toContain('Project B')
  act(() => { vi.advanceTimersByTime(1000) })
  expect(rows[0].textContent).toContain('5s')
  hidden = true
  fireEvent(document, new Event('visibilitychange'))
  const paused = rows[0].textContent
  act(() => { vi.advanceTimersByTime(2000) })
  expect(rows[0].textContent).toBe(paused)
  hidden = false
  fireEvent(document, new Event('visibilitychange'))
  expect(rows[0].textContent).toContain('7s')
  fireEvent.click(rows[0])
  expect(useAgent.getState().resumeChat).toHaveBeenCalledWith('b', '/other', 'reply-b')
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('shows paused follow-ups separately from a still running task', () => {
  useAgent.setState({ queues: { a: [{ id: 'q', text: 'Later', mentions: [] }] }, pausedQueues: { a: true } })
  render(<AgentTaskCenter />)
  open()
  const row = screen.getByRole('button', { name: /Task a/ })
  expect(row.textContent).toContain('agent.queue.paused 1')
  expect(row.textContent).toContain('agent.tasks.running')
  act(() => { useAgent.setState({ pausedQueues: {} }) })
  expect(row.textContent).toContain('agent.queue.badge 1')
  expect(useUi.getState().toasts).toHaveLength(0)
})

it('keeps live tasks accessible with history disabled and opens the project filter when enabled', () => {
  useSettings.setState({ agentHistoryEnabled: false })
  render(<AgentTaskCenter />)
  open()
  expect(screen.getByText('Task a')).toBeTruthy()
  expect(screen.queryByText('agent.tasks.project')).toBeNull()
  act(() => useSettings.setState({ agentHistoryEnabled: true }))
  fireEvent.click(screen.getByText('agent.tasks.project'))
  expect(useUi.getState()).toMatchObject({ historyOpen: true, historyTasks: true })
  act(() => useUi.getState().closeHistory())
  expect(useUi.getState().historyTasks).toBe(false)
})

it('alerts once for a background failure and opens the right reply from the toast', () => {
  vi.mocked(document.hasFocus).mockReturnValue(false)
  render(<><AgentTaskCenter /><Toasts /></>)
  const failed: AgentChat = { ...chat(), status: 'error' }
  act(() => useAgent.setState({ chats: { a: failed }, running: {} }))
  act(() => useAgent.setState({ chats: { a: { ...failed } } }))
  expect(api.requestTaskAttention).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('alert').textContent).toContain('Task a · agent.tasks.failed')
  fireEvent.click(screen.getByText('agent.tasks.open'))
  expect(useAgent.getState().resumeChat).toHaveBeenCalledWith('a', '/repo', 'reply-a')
  expect(useUi.getState().toasts).toHaveLength(0)
})

it('stays silent for a focused chat, muted alerts and replayed history', () => {
  useTabs.setState({ activeId: 'chat:a' })
  render(<AgentTaskCenter />)
  const finish = () => useAgent.setState({ chats: { a: { ...chat(), status: 'idle' } }, running: {} })
  act(finish)
  expect(useUi.getState().toasts).toHaveLength(0)
  act(() => useSettings.setState({ agentTaskAlerts: false }))
  vi.mocked(document.hasFocus).mockReturnValue(false)
  act(() => useAgent.setState({ chats: { a: chat() }, running: { a: 1000 } }))
  act(finish)
  act(() => useSettings.setState({ agentTaskAlerts: true }))
  expect(useUi.getState().toasts).toHaveLength(0)
  expect(api.requestTaskAttention).not.toHaveBeenCalled()
})

it('opens the change panel for an outstanding review instead of losing the review intent', () => {
  const source = chat()
  source.status = 'idle'
  source.messages[0].changes = {
    snapshot: { worktree: 'before', afterWorktree: 'after' },
    files: [{ path: 'a.ts', status: 'M', additions: 1, deletions: 1, binary: false }],
    additions: 1, deletions: 1, truncated: false,
  }
  useAgent.setState({ chats: { a: source }, running: {} })
  render(<AgentTaskCenter />)
  open()
  fireEvent.click(screen.getByText('Task a'))
  expect(useAgent.getState().resumeChat).toHaveBeenCalledWith('a', '/repo', 'reply-a', 'review')
})

it('separates reviewed files from verification results and ignores an older turn', () => {
  const source = chat()
  source.status = 'idle'
  source.messages[0].changes = {
    snapshot: { worktree: 'before', afterWorktree: 'after' }, reviewedPaths: ['a.ts'],
    files: [{ path: 'a.ts', status: 'M', additions: 1, deletions: 1, binary: false }],
    additions: 1, deletions: 1, truncated: false,
  }
  useAgent.setState({ chats: { a: source }, running: {} })
  const batch = { root: '/repo', chatId: 'a', messageId: 'reply-a', id: 'one', stopping: false, stale: false,
    items: [{ command: 'cargo check', status: 'passed' as const }] }
  useVerification.setState({ batches: { a: { ...batch, messageId: 'old' } } })
  render(<AgentTaskCenter />)
  open()
  expect(screen.getByText(/agent.review.reviewed/)).toBeTruthy()
  expect(screen.getByText('agent.verify.unchecked')).toBeTruthy()
  act(() => useVerification.setState({ batches: { a: batch } }))
  expect(screen.getByText('agent.verify.passed')).toBeTruthy()
  act(() => invalidateVerifications('/repo'))
  expect(screen.getByText('agent.verify.stale')).toBeTruthy()
  expect(screen.queryByText('agent.verify.passed')).toBeNull()
  expect(useUi.getState().toasts).toHaveLength(0)
})

it('can stop a background check even if the source chat moved to a later turn', () => {
  useVerification.setState({ batches: { a: {
    id: 'batch', chatId: 'a', root: '/repo', messageId: 'earlier', stale: false, stopping: false,
    items: [{ command: 'pnpm run lint', status: 'running' }],
  } } })
  render(<AgentTaskCenter />)
  open()
  expect(screen.getByText('pnpm run lint')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'agent.stop' }))
  expect(api.agentVerifyStop).toHaveBeenCalledExactlyOnceWith('batch-0')
  expect(useVerification.getState().batches.a.stopping).toBe(true)
  expect(useAgent.getState().resumeChat).not.toHaveBeenCalled()
})
