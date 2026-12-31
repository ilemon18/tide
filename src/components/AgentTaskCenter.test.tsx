// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAgent, type AgentChat } from '../store/agent'
import { useSettings } from '../store/settings'
import { useVerification, invalidateVerifications } from '../store/agentVerification'
import { useTabs } from '../store/tabs'
import { useUi } from '../store/ui'
import { runRuntimeCommand, runtimeCommandAvailable } from '../lib/commandRuntime'
import { readAgentWork } from '../lib/agentRecovery'
import { budget } from '../lib/memoryBudget'
import { flushAgentWork, useAgentRecoveryFailures, watchAgentWork } from '../lib/agentRecoverySync'
import { api } from '../lib/ipc'
import AgentTaskCenter from './AgentTaskCenter'
import { Toasts } from './Toasts'

vi.mock('../store/agent', async () => {
  const { create } = await import('zustand')
  return {
    useAgent: create(() => ({
      chats: {}, chatDrafts: {}, queues: {}, pausedQueues: {}, writeDecisions: {}, running: {}, pages: {}, deletingChats: {},
      markAllReviewed: vi.fn().mockReturnValue(true),
      resumeChat: vi.fn().mockResolvedValue(true), setQueuePaused: vi.fn(), continueInterrupted: vi.fn(), sendMessage: vi.fn(),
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
  useSettings.setState({ agentTaskAlerts: true, agentTaskSounds: false, agentHistoryEnabled: true, shortcutOverrides: {} })
  useAgent.setState({ chats: { a: chat() }, running: { a: 1000 }, pages: {}, chatDrafts: {}, queues: {}, pausedQueues: {},
    writeDecisions: {}, resumingChatId: null, forkingChatId: null })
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

it('opens from the command, reflects custom bindings and searches only titles and project names', () => {
  const b = { ...chat('b'), title: 'Fix layout' }
  b.messages[0].text = 'Transcript detail'
  useAgent.setState({ chats: { a: chat(), b },
    chatDrafts: { b: { text: 'Private draft', mentions: [] } },
    queues: { b: [{ id: 'q', text: 'Queued follow-up', mentions: [] }] },
  })
  const { unmount } = render(<AgentTaskCenter />)
  expect(runtimeCommandAvailable('agent.tasks')).toBe(true)
  expect(runtimeCommandAvailable('agent.nextTask')).toBe(false)
  act(() => useSettings.setState({ shortcutOverrides: { 'agent.tasks': ['f6'] } }))
  expect(screen.getByRole('button', { name: /agent.tasks.center/ }).getAttribute('data-tip')).toContain('F6')
  act(() => { runRuntimeCommand('agent.tasks') })
  const search = screen.getByRole('searchbox', { name: 'agent.tasks.search' })
  expect(document.activeElement).toBe(search)
  for (const value of ['private', 'queued', 'transcript']) {
    fireEvent.change(search, { target: { value } })
    expect(screen.getByRole('status', { name: 'search.noResults' }).textContent).toBe('')
    expect(search.hasAttribute('aria-activedescendant')).toBe(false)
    fireEvent.keyDown(search, { key: 'Enter' })
  }
  expect(useAgent.getState().resumeChat).not.toHaveBeenCalled()
  fireEvent.change(search, { target: { value: '  PROJECT   LayOUT ' } })
  expect(screen.queryByText('Task a')).toBeNull()
  expect(screen.getByText('Fix layout')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'agent.tasks.all 1' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'agent.tasks.unsent 1' }))
  fireEvent.click(screen.getByRole('button', { name: 'agent.tasks.currentOnly' }))
  expect(screen.getByRole('status', { name: 'search.noResults' }).textContent).toBe('')
  fireEvent.click(screen.getByRole('button', { name: 'agent.tasks.currentOnly' }))
  expect(document.activeElement).toBe(search)
  fireEvent.keyDown(search, { key: 'Enter' })
  expect(useAgent.getState().resumeChat).toHaveBeenCalledExactlyOnceWith('b', '/other')
  expect(useAgent.getState().sendMessage).not.toHaveBeenCalled()
  unmount()
  expect(runtimeCommandAvailable('agent.tasks')).toBe(false)
})

it('wraps keyboard selection, respects IME and keeps the chosen chat through a live reorder', () => {
  useAgent.setState({ chats: { a: chat(), b: chat('b') } })
  render(<AgentTaskCenter />)
  open()
  const search = screen.getByRole('searchbox')
  const selected = () => document.getElementById(search.getAttribute('aria-activedescendant')!)?.textContent
  expect(selected()).toContain('Task a')
  fireEvent.compositionStart(search)
  fireEvent.keyDown(search, { key: 'ArrowDown' })
  fireEvent.keyDown(search, { key: 'Enter' })
  fireEvent.compositionEnd(search)
  fireEvent.keyDown(search, { key: 'Enter', keyCode: 229 })
  fireEvent.keyDown(search, { key: 'Enter', repeat: true })
  fireEvent.keyDown(search, { key: 'ArrowDown', shiftKey: true })
  expect(selected()).toContain('Task a')
  expect(useAgent.getState().resumeChat).not.toHaveBeenCalled()
  fireEvent.keyDown(search, { key: 'ArrowUp' })
  expect(selected()).toContain('Task b')
  fireEvent.keyDown(search, { key: 'ArrowDown' })
  expect(selected()).toContain('Task a')
  fireEvent.keyDown(search, { key: 'ArrowDown' })
  act(() => useAgent.setState({ queues: { b: [{ id: 'q', text: 'Later', mentions: [] }] }, pausedQueues: { b: true } }))
  expect(screen.getAllByRole('button', { name: /Task [ab]/ })[0].textContent).toContain('Task b')
  expect(selected()).toContain('Task b')
  expect(document.activeElement).toBe(search)
  fireEvent.keyDown(search, { key: 'Enter' })
  expect(useAgent.getState().resumeChat).toHaveBeenCalledExactlyOnceWith('b', '/other', 'reply-b')
  expect(useAgent.getState().setQueuePaused).not.toHaveBeenCalled()
})

it('cycles only through live attention rows in priority order and suspends navigation while busy', async () => {
  const a: AgentChat = { ...chat(), status: 'error', activeRunId: undefined }
  const b = chat('b')
  b.messages[0].items = [{ type: 'permission', id: 'p', text: '', runId: 'run', permissionState: 'pending' }]
  useAgent.setState({ chats: { a, b }, running: { b: 1000 } })
  const { unmount } = render(<AgentTaskCenter />)
  const next = () => runRuntimeCommand('agent.nextTask')
  const resume = useAgent.getState().resumeChat
  await next()
  expect(resume).toHaveBeenCalledExactlyOnceWith('b', '/other', 'reply-b')
  act(() => useTabs.setState({ activeId: 'chat:b' }))
  await next()
  expect(resume).toHaveBeenLastCalledWith('a', '/repo', 'reply-a')
  act(() => useTabs.setState({ activeId: 'chat:a' }))
  await next()
  expect(resume).toHaveBeenLastCalledWith('b', '/other', 'reply-b')
  act(() => useAgent.setState({ resumingChatId: 'b' }))
  expect(runtimeCommandAvailable('agent.nextTask')).toBe(false)
  await next()
  act(() => useAgent.setState({ resumingChatId: null, chats: { a: chat(), b: chat('b') } }))
  expect(runtimeCommandAvailable('agent.nextTask')).toBe(false)
  await next()
  expect(resume).toHaveBeenCalledTimes(3)
  expect(useAgent.getState().continueInterrupted).not.toHaveBeenCalled()
  expect(useAgent.getState().sendMessage).not.toHaveBeenCalled()
  expect(screen.queryByRole('dialog')).toBeNull()
  unmount()
  expect(runtimeCommandAvailable('agent.nextTask')).toBe(false)
})

it('routes a write decision to its chat without granting permission or starting a queued write', () => {
  const decision = { runId: 'run', waiting: false, canOverride: true, decide: vi.fn() }
  useAgent.setState({ chats: { a: chat(), b: chat('b') }, writeDecisions: { b: decision } })
  render(<AgentTaskCenter />)
  expect(runtimeCommandAvailable('agent.nextTask')).toBe(true)
  open()
  fireEvent.click(screen.getByRole('button', { name: 'agent.tasks.attention 1' }))
  expect(screen.queryByText('Task a')).toBeNull()
  fireEvent.click(screen.getByText('agent.write.choose'))
  expect(useAgent.getState().resumeChat).toHaveBeenCalledExactlyOnceWith('b', '/other', 'reply-b')
  act(() => useAgent.setState({ writeDecisions: { b: { ...decision, waiting: true } } }))
  open()
  expect(screen.getByText('agent.write.waiting')).toBeTruthy()
  expect(screen.queryByText('agent.write.choose')).toBeNull()
  act(() => useAgent.setState({ writeDecisions: {} }))
  expect(runtimeCommandAvailable('agent.nextTask')).toBe(false)
  expect(screen.getByRole('button', { name: 'agent.tasks.attention 0' })).toBeTruthy()
  expect(decision.decide).not.toHaveBeenCalled()
  expect(useAgent.getState().sendMessage).not.toHaveBeenCalled()
  expect(useAgent.getState().setQueuePaused).not.toHaveBeenCalled()
})

it('filters by earlier file changes and incomplete evidence without opening or marking a review', () => {
  const a: AgentChat = { ...chat(), status: 'idle', activeRunId: undefined }
  a.messages[0].changes = {
    snapshot: { worktree: 'before', afterWorktree: 'after' },
    files: [{ path: 'a.ts', status: 'M', additions: 1, deletions: 1, binary: false }],
    additions: 1, deletions: 1, truncated: false,
  }
  a.messages.push({ id: 'later', role: 'assistant', at: 2000, completion: 'completed', readOnly: true })
  const b: AgentChat = { ...chat('b'), status: 'idle', activeRunId: undefined }
  useAgent.setState({ chats: { a, b }, running: {} })
  render(<AgentTaskCenter />)
  open()
  fireEvent.click(screen.getByRole('button', { name: 'agent.taskDiff.title 1' }))
  expect(screen.getByRole('button', { name: /Task a/ }).textContent).toContain('agent.tasks.remaining 1')
  expect(screen.queryByText('Task b')).toBeNull()
  const warning: AgentChat = { ...b, messages: [{ ...b.messages[0], changeWarning: 'overlap' }] }
  act(() => useAgent.setState({ chats: { a, b: warning } }))
  expect(screen.getByRole('button', { name: 'agent.taskDiff.title 2' }).getAttribute('aria-pressed')).toBe('true')
  expect(screen.getByRole('button', { name: /Task b/ }).textContent).toContain('agent.taskDiff.check')
  expect(screen.queryByRole('button', { name: 'agent.tasks.markAllReviewed' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'agent.tasks.currentOnly' }))
  expect(screen.queryByText('Task b')).toBeNull()
  expect(screen.getByRole('button', { name: 'agent.taskDiff.title 1' })).toBeTruthy()
  expect(useAgent.getState().markAllReviewed).not.toHaveBeenCalled()
  expect(useAgent.getState().resumeChat).not.toHaveBeenCalled()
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
  expect(rows[0].textContent).toContain('agent.tasks.approval')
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

it('opens the task center from a recovery warning and retries only the selected local copy', () => {
  useSettings.setState({ agentRecovery: true })
  const idle = (id: string): AgentChat => ({ ...chat(id), status: 'idle', activeRunId: undefined, messages: [] })
  const a = idle('a')
  const b = idle('b')
  const draft = { text: 'Private unfinished work', mentions: [] }
  useAgent.setState({ chats: { a, b }, running: {}, chatDrafts: { a: draft, b: draft } })
  watchAgentWork([a, b])
  try {
    render(<><AgentTaskCenter /><Toasts /></>)
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota') })
    act(() => flushAgentWork())
    expect(screen.getByText('agent.recovery.saveFailed')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'agent.tasks.center' }))
    fireEvent.click(screen.getByRole('button', { name: 'agent.tasks.attention 2' }))
    fireEvent.click(screen.getByRole('button', { name: 'agent.tasks.currentOnly' }))
    expect(screen.getByText('agent.recovery.storage')).toBeTruthy()
    expect(screen.queryByText('Task b')).toBeNull()
    expect(document.body.textContent).not.toContain(draft.text)
    write.mockRestore()
    fireEvent.click(screen.getByRole('button', { name: 'agent.recovery.retry' }))
    expect(readAgentWork(a.id, a.root)?.draft).toEqual(draft)
    expect(readAgentWork(b.id, b.root)).toBeUndefined()
    expect(screen.getByText('agent.recovery.saved')).toBeTruthy()
    expect(screen.queryByText('agent.recovery.retry')).toBeNull()
    expect(screen.getByRole('button', { name: 'agent.tasks.attention 0' })).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('searchbox'))
    fireEvent.click(screen.getByRole('button', { name: 'agent.tasks.unsent 1' }))
    expect(screen.getByText('Task a')).toBeTruthy()
    expect(useAgent.getState().resumeChat).not.toHaveBeenCalled()
    expect(useAgent.getState().sendMessage).not.toHaveBeenCalled()
    expect(useAgent.getState().setQueuePaused).not.toHaveBeenCalled()
    expect(api.requestTaskAttention).not.toHaveBeenCalled()
  } finally {
    act(() => {
      watchAgentWork([])
      useSettings.setState({ agentRecovery: false })
    })
  }
})

it('links waiting chats to all unsent work without retrying, leaking text or opening a chat', () => {
  const draft = { text: 'private content', mentions: [] }
  useAgent.setState({ chats: { a: chat(), b: chat('b') }, chatDrafts: { a: draft, b: draft } })
  try {
    useAgentRecoveryFailures.setState(new Map([['a', { root: '/repo', reason: 'capacity' as const }]]), true)
    render(<AgentTaskCenter />)
    open()
    fireEvent.click(screen.getByRole('button', { name: 'agent.tasks.attention 1' }))
    fireEvent.click(screen.getByRole('button', { name: 'agent.tasks.currentOnly' }))
    const search = screen.getByRole('searchbox')
    fireEvent.change(search, { target: { value: 'Project A' } })
    expect(screen.getByText('agent.recovery.capacity ' + budget.agentSessionTabs())).toBeTruthy()
    expect(screen.getByText('agent.recovery.waiting')).toBeTruthy()
    expect(screen.queryByText('agent.recovery.retry')).toBeNull()
    expect(screen.queryByText('Task b')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'agent.recovery.showUnsent' }))
    expect(screen.getByRole('button', { name: 'agent.tasks.unsent 2' }).getAttribute('aria-pressed')).toBe('true')
    expect(document.activeElement).toBe(search)
    expect(screen.getByText('Task b')).toBeTruthy()
    expect(screen.queryByText('agent.recovery.showUnsent')).toBeNull()
    expect(document.body.textContent).not.toContain(draft.text)
    expect(useAgent.getState().resumeChat).not.toHaveBeenCalled()
    expect(useAgent.getState().sendMessage).not.toHaveBeenCalled()
    act(() => useAgentRecoveryFailures.setState(new Map(), true))
    expect(screen.queryByText('agent.recovery.waiting')).toBeNull()
    expect(screen.getByRole('button', { name: 'agent.tasks.attention 0' })).toBeTruthy()
  } finally {
    act(() => useAgentRecoveryFailures.setState(new Map(), true))
  }
})

it('ignores a recovery warning from a different project or a consumed draft', () => {
  useAgent.setState({ chatDrafts: { a: { text: 'private', mentions: [] } } })
  try {
    useAgentRecoveryFailures.setState(new Map([['a', { root: '/elsewhere', reason: 'invalid' as const }]]), true)
    render(<AgentTaskCenter />)
    open()
    expect(screen.queryByText('agent.recovery.retry')).toBeNull()
    act(() => useAgentRecoveryFailures.setState(new Map([['a', { root: '/repo', reason: 'limit' as const }]]), true))
    expect(screen.getByText('agent.recovery.limit')).toBeTruthy()
    act(() => useAgent.setState({ chatDrafts: {} }))
    expect(screen.queryByText('agent.recovery.retry')).toBeNull()
    expect(screen.getByRole('button', { name: 'agent.tasks.attention 0' })).toBeTruthy()
  } finally {
    act(() => useAgentRecoveryFailures.setState(new Map(), true))
  }
})

it('finds draft-only chats across projects without displaying or sending their contents', () => {
  const draft: AgentChat = { ...chat('b'), status: 'idle', activeRunId: undefined, messages: [] }
  useAgent.setState({ chats: { a: chat(), b: draft }, chatDrafts: { b: { text: 'Private text', mentions: [] } } })
  render(<AgentTaskCenter />)
  expect(screen.getByRole('button', { name: /agent.tasks.center/ }).textContent).toBe('1')
  open()
  fireEvent.click(screen.getByRole('button', { name: 'agent.tasks.unsent 1' }))
  expect(screen.queryByText('Task a')).toBeNull()
  expect(screen.getByRole('button', { name: /Task b/ }).textContent).toContain('agent.tasks.draft')
  expect(document.body.textContent).not.toContain('Private text')
  const scope = screen.getByRole('button', { name: 'agent.tasks.currentOnly' })
  fireEvent.click(scope)
  expect(screen.getByRole('button', { name: 'agent.tasks.unsent 0' }).getAttribute('aria-pressed')).toBe('true')
  expect(screen.getByRole('status', { name: 'search.noResults' }).textContent).toBe('')
  expect(screen.queryByText('Task b')).toBeNull()
  fireEvent.click(scope)
  fireEvent.click(screen.getByText('Task b'))
  expect(useAgent.getState().resumeChat).toHaveBeenCalledExactlyOnceWith('b', '/other')
  expect(useAgent.getState().sendMessage).not.toHaveBeenCalled()
  open()
  expect(screen.getByRole('button', { name: 'agent.tasks.all 2' }).getAttribute('aria-pressed')).toBe('true')
  act(() => useAgent.setState({ chatDrafts: {} }))
  expect(screen.queryByText('Task b')).toBeNull()
  expect(useUi.getState().toasts).toHaveLength(0)
})

it('prioritizes interrupted turns over manual stops and only navigates to the interrupted reply', () => {
  const a: AgentChat = { ...chat(), status: 'cancelled', activeRunId: undefined }
  const b: AgentChat = { ...chat('b'), status: 'cancelled', activeRunId: undefined }
  const page = { messages: [], hasPendingQuestion: false, hasUnhandledPlanAction: false, pendingMessageId: null,
    hasEarlier: false, hasLater: false, total: 1 }
  useAgent.setState({ chats: { a, b }, running: {}, pages: {
    a: { ...page, header: { ...a, status: 'cancelled' } }, b: { ...page, header: { ...b, status: 'running' } },
  } })
  render(<AgentTaskCenter />)
  expect(screen.getByRole('button', { name: /agent.tasks.interrupted 1.*agent.tasks.stopped 1/ }).textContent).toBe('1')
  open()
  expect(screen.getAllByRole('button', { name: /Task [ab]/ })[0].textContent).toContain('agent.tasks.interrupted')
  fireEvent.click(screen.getByRole('button', { name: 'agent.tasks.attention 1' }))
  expect(screen.queryByText('Task a')).toBeNull()
  fireEvent.click(screen.getByText('Task b'))
  expect(useAgent.getState().resumeChat).toHaveBeenCalledExactlyOnceWith('b', '/other', 'reply-b')
  expect(useAgent.getState().continueInterrupted).not.toHaveBeenCalled()
  expect(api.requestTaskAttention).not.toHaveBeenCalled()
})

it('counts a paused queue with a draft once per filter and keeps automatic follow-ups out of attention', () => {
  useAgent.setState({
    chatDrafts: { a: { text: 'Draft', mentions: [] } },
    queues: { a: [{ id: 'q', text: 'Queued', mentions: [] }] }, pausedQueues: { a: true },
  })
  render(<AgentTaskCenter />)
  open()
  fireEvent.click(screen.getByRole('button', { name: 'agent.tasks.attention 1' }))
  expect(screen.getByText('Task a')).toBeTruthy()
  act(() => useAgent.setState({ pausedQueues: {} }))
  expect(screen.queryByText('Task a')).toBeNull()
  expect(screen.getByRole('button', { name: 'agent.tasks.attention 0' })).toBeTruthy()
  act(() => useAgent.setState({ chatDrafts: {}, pausedQueues: { a: true } }))
  fireEvent.click(screen.getByRole('button', { name: 'agent.tasks.unsent 1' }))
  fireEvent.click(screen.getByText('Task a'))
  expect(useAgent.getState().resumeChat).toHaveBeenCalledExactlyOnceWith('a', '/repo')
  expect(useAgent.getState().setQueuePaused).not.toHaveBeenCalled()
  expect(useAgent.getState().sendMessage).not.toHaveBeenCalled()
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

it('plays background sounds without visual alerts and ignores focused or replayed completions', () => {
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
  useSettings.setState({ agentTaskAlerts: false, agentTaskSounds: true, agentCompletedSound: true })
  useTabs.setState({ activeId: 'chat:a' })
  render(<AgentTaskCenter />)
  const finish = () => useAgent.setState({ chats: { a: { ...chat(), status: 'idle' } }, running: {} })
  act(finish)
  hidden = true
  act(finish)
  expect(play).not.toHaveBeenCalled()
  act(() => useAgent.setState({ chats: { a: chat() }, running: { a: 6000 } }))
  act(finish)
  expect(play).toHaveBeenCalledTimes(1)
  expect(useUi.getState().toasts).toHaveLength(0)
  expect(api.requestTaskAttention).not.toHaveBeenCalled()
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

it('navigates to the composer from unsent and to review from attention for the same task', () => {
  const source = chat()
  source.status = 'idle'
  source.messages[0].changes = {
    snapshot: { worktree: 'before', afterWorktree: 'after' },
    files: [{ path: 'a.ts', status: 'M', additions: 1, deletions: 1, binary: false }],
    additions: 1, deletions: 1, truncated: false,
  }
  useAgent.setState({ chats: { a: source }, running: {}, chatDrafts: { a: { text: '', mentions: [], command: 'plan' } } })
  render(<AgentTaskCenter />)
  open()
  fireEvent.click(screen.getByRole('button', { name: 'agent.tasks.unsent 1' }))
  fireEvent.click(screen.getByText('Task a'))
  expect(useAgent.getState().resumeChat).toHaveBeenCalledExactlyOnceWith('a', '/repo')
  open()
  fireEvent.click(screen.getByRole('button', { name: 'agent.tasks.attention 1' }))
  fireEvent.click(screen.getByText('Task a'))
  expect(useAgent.getState().resumeChat).toHaveBeenLastCalledWith('a', '/repo', 'reply-a', 'review')
})

it('marks just the selected task without opening its chat or dismissing the center', () => {
  const source = chat()
  source.status = 'idle'
  const changes = {
    snapshot: { worktree: 'before', afterWorktree: 'after' },
    files: [{ path: 'a.ts', status: 'M' as const, additions: 1, deletions: 1, binary: false }],
    additions: 1, deletions: 1, truncated: false,
  }
  source.messages[0].changes = changes
  const other = chat('b')
  other.status = 'idle'
  other.messages[0].changes = { ...changes, truncated: true }
  useAgent.setState({ chats: { a: source, b: other }, running: {} })
  render(<AgentTaskCenter />)
  open()
  const review = screen.getByRole('button', { name: 'agent.tasks.markAllReviewed' })
  expect(review.getAttribute('data-tip')).toBe('agent.tasks.markAllReviewed')
  expect(review.getAttribute('aria-describedby')).toBe(screen.getByText('Task a').id)
  fireEvent.click(review)
  expect(useAgent.getState().markAllReviewed).toHaveBeenCalledExactlyOnceWith('a', '/repo', 'reply-a')
  expect(useAgent.getState().resumeChat).not.toHaveBeenCalled()
  expect(screen.getByText('Task b')).toBeTruthy()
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
  expect(screen.getByRole('button', { name: 'agent.tasks.attention 0' })).toBeTruthy()
  act(() => useVerification.setState({ batches: { a: batch } }))
  expect(screen.getByText('agent.verify.passed')).toBeTruthy()
  act(() => invalidateVerifications('/repo'))
  expect(screen.getByText('agent.verify.stale')).toBeTruthy()
  expect(screen.queryByText('agent.verify.passed')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'agent.tasks.attention 1' }))
  expect(screen.getByText('Task a')).toBeTruthy()
  const failed = { ...batch, items: [{ command: 'cargo check', status: 'failed' as const }] }
  act(() => useVerification.setState({ batches: { a: failed } }))
  expect(screen.getByText('agent.verify.failed')).toBeTruthy()
  for (const wrong of [{ root: '/other' }, { chatId: 'b' }, { messageId: 'older' }]) {
    act(() => useVerification.setState({ batches: { a: { ...failed, ...wrong } } }))
    expect(screen.queryByText('Task a')).toBeNull()
    expect(screen.getByRole('button', { name: 'agent.tasks.attention 0' })).toBeTruthy()
  }
  expect(useUi.getState().toasts).toHaveLength(0)
})

it('hides the command and stop control for a check outside the selected project', () => {
  useAgent.setState({ chats: { a: chat(), b: chat('b') } })
  useVerification.setState({ batches: { b: {
    id: 'batch', chatId: 'b', root: '/other', messageId: 'earlier', stale: false, stopping: false,
    items: [{ command: 'cargo check', status: 'running' }],
  } } })
  render(<AgentTaskCenter />)
  open()
  expect(screen.getByText('cargo check')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'agent.tasks.currentOnly' }))
  expect(screen.queryByText('cargo check')).toBeNull()
  expect(screen.queryByRole('button', { name: 'agent.stop' })).toBeNull()
  expect(api.agentVerifyStop).not.toHaveBeenCalled()
  expect(useVerification.getState().batches.b.stopping).toBe(false)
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
