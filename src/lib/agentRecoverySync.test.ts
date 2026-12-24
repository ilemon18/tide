// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgentChat } from '../store/agent'
import { readAgentWork, writeAgentWork, type AgentWork } from './agentRecovery'
import { budget } from './memoryBudget'

const root = '/repo'
const ref = { id: 'chat-a', root }
const chat: AgentChat = {
  v: 1, id: ref.id, root, title: 'Saved', provider: 'codex', model: 'm', effort: 'high', sessionId: 'session',
  messages: [], status: 'idle', error: null, createdAt: 1, updatedAt: 1,
}
const work: AgentWork = {
  draft: { text: 'Unsent', mentions: [] }, selection: { anchor: 4, head: 1 },
  queue: [{ id: 'q-a', text: 'Follow up', mentions: [] }], paused: false,
}
const mocks = vi.hoisted(() => ({
  open: vi.fn(), activate: vi.fn(), load: vi.fn(), send: vi.fn(), toast: vi.fn(), primary: true,
  tabs: [{ id: 'chat-a', root: '/repo' }],
}))
vi.mock('../i18n', () => ({ t: (key: string) => key }))
vi.mock('../store/ui', () => ({ useUi: { getState: () => ({ toast: mocks.toast }) } }))
vi.mock('./ipc', () => ({ api: {
  agentTabsLoad: async () => ({ tabs: mocks.tabs, active: 'chat-a' }),
  agentTabsSave: vi.fn().mockResolvedValue(undefined),
} }))
vi.mock('../store/workspace', () => ({
  get IS_PRIMARY_WINDOW() { return mocks.primary },
  useWorkspace: { getState: () => ({ roots: [{ id: '/repo', lifetime: 1 }] }) },
}))
vi.mock('../store/settings', async () => {
  const { create } = await import('zustand')
  return { useSettings: create(() => ({ agentEnabled: true, agentRecovery: true })) }
})
vi.mock('../store/tabs', () => ({ useTabs: {
  getState: () => ({ tabs: [{ kind: 'chat', id: 'chat:chat-a', root: '/repo' }],
    openChat: mocks.open, activate: mocks.activate, activeId: 'chat:chat-a' }),
  subscribe: vi.fn(),
} }))
vi.mock('../store/agent', async () => {
  const { create } = await import('zustand')
  return { chatTabId: (id: string) => 'chat:' + id, flushAgentChatWrites: vi.fn(), useAgent: create(() => ({
    loadChat: mocks.load, sendMessage: mocks.send, chats: {}, chatDrafts: {}, queues: {},
    interjecting: {}, deletingChats: {}, pausedQueues: {},
  })) }
})

beforeEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
  vi.useFakeTimers()
  mocks.primary = true
  mocks.tabs = [ref]
  writeAgentWork(ref.id, root, work)
})
afterEach(async () => {
  vi.restoreAllMocks()
  const { watchAgentWork } = await import('./agentRecoverySync')
  if (mocks.primary) watchAgentWork([])
  vi.useRealTimers()
  localStorage.clear()
})

async function setup() {
  const { useAgent } = await import('../store/agent')
  const { useSettings } = await import('../store/settings')
  useAgent.setState({ chats: {}, chatDrafts: {}, queues: {}, pausedQueues: {} })
  useSettings.setState({ agentEnabled: true, agentRecovery: true })
  const session = await import('./agentSession')
  const sync = await import('./agentRecoverySync')
  mocks.load.mockImplementation(async () => useAgent.setState({ chats: { [ref.id]: chat } }))
  return { useAgent, useSettings, session, sync }
}

it('restores the range, active tab and paused queue before opening the chat, without launching anything', async () => {
  const { useAgent, session, sync } = await setup()
  mocks.open.mockImplementationOnce(() => {
    expect(useAgent.getState().chatDrafts[ref.id]).toEqual(work.draft)
    expect(sync.composerRange(ref.id, 6)).toEqual(work.selection)
  })
  await session.restoreAgentChats()
  expect(mocks.load).toHaveBeenCalledWith(ref.id, root)
  expect(mocks.activate).toHaveBeenCalledWith('chat:chat-a')
  expect(useAgent.getState().pausedQueues[ref.id]).toBe(true)
  expect(useAgent.getState().queues[ref.id]).toEqual(work.queue)
  expect(mocks.send).not.toHaveBeenCalled()
  const draft = { text: 'New draft', mentions: [] }
  useAgent.setState({ chatDrafts: { [ref.id]: draft } })
  sync.rememberComposerRange(ref.id, draft.text, 7, 2)
  session.flushAgentTabs()
  expect(readAgentWork(ref.id, root)).toEqual({ ...work, draft, paused: true, selection: { anchor: 7, head: 2 } })
})

it('does not replace live edits and skips missing, foreign or inactive workspaces', async () => {
  const { useAgent, session } = await setup()
  mocks.tabs = [ref, { id: 'closed', root: '/elsewhere' }, { id: 'foreign', root }, { id: 'missing', root }]
  const current = { text: 'New work', mentions: [] }
  mocks.load.mockImplementation(async (id: string) => {
    if (id === ref.id) useAgent.setState({ chats: { [id]: chat }, chatDrafts: { [id]: current } })
    if (id === 'foreign') useAgent.setState(s => ({ chats: { ...s.chats, foreign: { ...chat, id, root: '/other' } } }))
  })
  await session.restoreAgentChats()
  expect(useAgent.getState().chatDrafts[ref.id]).toBe(current)
  expect(useAgent.getState().queues[ref.id]).toBeUndefined()
  expect(mocks.load).not.toHaveBeenCalledWith('closed', expect.anything())
  expect(mocks.open).toHaveBeenCalledOnce()
})

it('keeps recovery confined to the primary window', async () => {
  mocks.primary = false
  const { session } = await setup()
  await session.restoreAgentChats()
  session.flushAgentTabs()
  expect(mocks.load).not.toHaveBeenCalled()
  expect(readAgentWork(ref.id, root)).toEqual(work)
})

it('clears copies without losing live work and disables subsequent writes on opt-out', async () => {
  const { useAgent, useSettings, session, sync } = await setup()
  await session.restoreAgentChats()
  expect(sync.clearSavedAgentWork()).toBe(true)
  sync.rememberComposerRange(ref.id, 'Unsent', 0, 1)
  session.flushAgentTabs()
  expect(readAgentWork(ref.id, root)).toBeUndefined()
  expect(useAgent.getState().queues[ref.id]).toEqual(work.queue)
  useAgent.setState({ chatDrafts: { [ref.id]: { text: 'Edited', mentions: [] } } })
  await vi.advanceTimersByTimeAsync(500)
  expect(readAgentWork(ref.id, root)?.draft?.text).toBe('Edited')
  useSettings.setState({ agentRecovery: false })
  useAgent.setState({ chatDrafts: { [ref.id]: { text: 'Private', mentions: [] } } })
  session.flushAgentTabs()
  expect(readAgentWork(ref.id, root)).toBeUndefined()
})

it('forgets a closed tab and never checkpoints a queued copy after it was consumed', async () => {
  const { useAgent, session, sync } = await setup()
  await session.restoreAgentChats()
  useAgent.setState({ queues: {}, pausedQueues: {} })
  await vi.advanceTimersByTimeAsync(0)
  expect(readAgentWork(ref.id, root)?.queue).toEqual([])
  sync.forgetAgentWork(ref.id)
  await vi.advanceTimersByTimeAsync(500)
  expect(readAgentWork(ref.id, root)).toBeUndefined()
})

it('retries the latest owned draft and held queue without retaining the old text or launching a turn', async () => {
  const { session, sync, useAgent } = await setup()
  await session.restoreAgentChats()
  mocks.toast.mockClear()
  const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota') })
  useAgent.setState({ chatDrafts: { [ref.id]: { text: 'private draft', mentions: [] } } })
  await vi.advanceTimersByTimeAsync(500)
  const failed = sync.useAgentRecoveryFailures.getState()
  expect(failed).toEqual(new Map([[ref.id, { root, reason: 'storage' }]]))
  expect(readAgentWork(ref.id, root)).toBeUndefined()
  expect(mocks.toast).toHaveBeenCalledExactlyOnceWith('agent.recovery.saveFailed', 'warning',
    expect.objectContaining({ label: 'agent.tasks.center' }))
  expect(sync.retryAgentWork(ref.id, '/other')).toBeUndefined()
  await vi.advanceTimersByTimeAsync(5000)
  expect(write).toHaveBeenCalledOnce()
  expect(sync.retryAgentWork(ref.id, root)).toBe('storage')
  expect(sync.useAgentRecoveryFailures.getState()).toBe(failed)
  expect(mocks.toast).toHaveBeenCalledOnce()
  write.mockRestore()

  const draft = { text: 'edited before retry', mentions: [] }
  useAgent.setState({ chatDrafts: { [ref.id]: draft } })
  sync.rememberComposerRange(ref.id, draft.text, 8, 3)
  expect(sync.retryAgentWork(ref.id, root)).toBe('saved')
  expect(readAgentWork(ref.id, root)).toEqual({ draft, queue: work.queue, paused: true, selection: { anchor: 8, head: 3 } })
  expect(sync.useAgentRecoveryFailures.getState().size).toBe(0)
  expect(sync.retryAgentWork(ref.id, root)).toBeUndefined()
  expect(useAgent.getState().pausedQueues[ref.id]).toBe(true)
  expect(mocks.send).not.toHaveBeenCalled()
})

it('retries storage failures on session flush without retrying them on unrelated edits', async () => {
  const { session, sync, useAgent } = await setup()
  await session.restoreAgentChats()
  const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => { throw new Error('quota') })
  useAgent.setState({ chatDrafts: { [ref.id]: { text: 'latest', mentions: [] } } })
  await vi.advanceTimersByTimeAsync(500)
  sync.watchAgentWork([ref, { id: 'second', root }])
  useAgent.setState(state => ({
    chats: { ...state.chats, second: { ...chat, id: 'second' } },
    chatDrafts: { ...state.chatDrafts, second: { text: 'unrelated', mentions: [] } },
  }))
  await vi.advanceTimersByTimeAsync(500)
  expect(write).toHaveBeenCalledTimes(2)
  expect(readAgentWork(ref.id, root)).toBeUndefined()
  expect(readAgentWork('second', root)?.draft?.text).toBe('unrelated')
  await session.flushAgentTabs()
  expect(readAgentWork(ref.id, root)?.draft?.text).toBe('latest')
  expect(sync.useAgentRecoveryFailures.getState().size).toBe(0)
  expect(mocks.send).not.toHaveBeenCalled()
})

it('checks the latest edits before restart and respects disabled recovery', async () => {
  const { session, sync, useAgent, useSettings } = await setup()
  await session.restoreAgentChats()
  session.installAgentBridge()
  const { agentBridge } = await import('./agentBridge')
  mocks.toast.mockClear()
  await agentBridge.flushBeforeInstall()
  vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => { throw new Error('quota') })
  useAgent.setState({ chatDrafts: { [ref.id]: { text: 'late edit', mentions: [] } } })
  expect(agentBridge.recoveryReadyForRestart()).toBe(false)
  expect(agentBridge.recoveryReadyForRestart()).toBe(false)
  expect(mocks.toast).not.toHaveBeenCalled()
  await agentBridge.flushBeforeInstall()
  expect(agentBridge.recoveryReadyForRestart()).toBe(true)
  expect(readAgentWork(ref.id, root)?.draft?.text).toBe('late edit')
  useSettings.setState({ agentRecovery: false })
  expect(sync.recoveryReadyForRestart()).toBe(true)
  expect(readAgentWork(ref.id, root)).toBeUndefined()
})

it('clears size failures on a successful edit without truncating or replaying the queue', async () => {
  const { session, sync, useAgent } = await setup()
  await session.restoreAgentChats()
  const text = 'x'.repeat(budget.agentRecoveryChars() + 1)
  useAgent.setState({ chatDrafts: { [ref.id]: { text, mentions: [] } } })
  await vi.advanceTimersByTimeAsync(500)
  expect(sync.useAgentRecoveryFailures.getState().get(ref.id)?.reason).toBe('limit')
  expect(useAgent.getState().chatDrafts[ref.id].text).toBe(text)
  expect(readAgentWork(ref.id, root)).toBeUndefined()
  useAgent.setState({ chatDrafts: { [ref.id]: { text: 'shorter', mentions: [] } } })
  await vi.advanceTimersByTimeAsync(500)
  expect(sync.useAgentRecoveryFailures.getState().size).toBe(0)
  expect(readAgentWork(ref.id, root)?.queue).toEqual(work.queue)
  expect(mocks.send).not.toHaveBeenCalled()
})

it.each(['forget', 'clear', 'opt-out', 'consumed'] as const)('invalidates failed copies after %s', async action => {
  const { session, sync, useAgent, useSettings } = await setup()
  await session.restoreAgentChats()
  const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => { throw new Error('quota') })
  useAgent.setState({ chatDrafts: {} })
  await vi.advanceTimersByTimeAsync(0)
  expect(sync.useAgentRecoveryFailures.getState().get(ref.id)?.reason).toBe('storage')
  if (action === 'forget') sync.forgetAgentWork(ref.id)
  if (action === 'clear') sync.clearSavedAgentWork()
  if (action === 'opt-out') useSettings.setState({ agentRecovery: false })
  if (action === 'consumed') useAgent.setState({ queues: {}, pausedQueues: {} })
  await vi.advanceTimersByTimeAsync(500)
  expect(sync.retryAgentWork(ref.id, root)).toBeUndefined()
  expect(sync.useAgentRecoveryFailures.getState().size).toBe(0)
  sync.flushAgentWork()
  expect(write).toHaveBeenCalledOnce()
  expect(readAgentWork(ref.id, root)).toBeUndefined()
})
