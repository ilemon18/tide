// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { create } from 'zustand'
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
  openTabs: [{ id: 'chat-a', root: '/repo' }],
  active: 'chat-a',
  saveTabs: vi.fn().mockResolvedValue(undefined),
}))
vi.mock('../i18n', () => ({ t: (key: string) => key }))
vi.mock('../store/ui', () => ({ useUi: { getState: () => ({ toast: mocks.toast }) } }))
vi.mock('./ipc', () => ({ api: {
  agentTabsLoad: async () => ({ tabs: mocks.tabs, active: 'chat-a' }),
  agentTabsSave: mocks.saveTabs,
} }))
vi.mock('../store/workspace', () => ({
  get IS_PRIMARY_WINDOW() { return mocks.primary },
  useWorkspace: { getState: () => ({ roots: [{ id: '/repo', lifetime: 1 }] }) },
}))
vi.mock('../store/tabs', () => ({ useTabs: {
  getState: () => ({ tabs: mocks.openTabs.map(tab => ({ ...tab, kind: 'chat', id: 'chat:' + tab.id })),
    openChat: mocks.open, activate: mocks.activate, activeId: 'chat:' + mocks.active }),
  subscribe: vi.fn(),
} }))

beforeEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
  vi.useFakeTimers()
  // Each simulated window needs fresh stores so earlier subscriptions cannot flush its drafts.
  vi.doMock('../store/settings', () => ({
    useSettings: create(() => ({ agentEnabled: true, agentRecovery: true })),
  }))
  vi.doMock('../store/agent', () => ({
    chatTabId: (id: string) => 'chat:' + id, flushAgentChatWrites: vi.fn(),
    useAgent: create(() => ({
      loadChat: mocks.load, sendMessage: mocks.send, chats: {}, chatDrafts: {}, queues: {},
      interjecting: {}, deletingChats: {}, pausedQueues: {},
    })),
  }))
  mocks.primary = true
  mocks.tabs = [ref]
  mocks.openTabs = [ref]
  mocks.active = ref.id
  writeAgentWork(ref.id, root, work)
})
afterEach(async () => {
  vi.restoreAllMocks()
  const { detachAgentWork } = await import('./agentRecoverySync')
  detachAgentWork()
  vi.useRealTimers()
  localStorage.clear()
})

async function setup() {
  const { useAgent } = await import('../store/agent')
  const { useSettings } = await import('../store/settings')
  const session = await import('./agentSession')
  const sync = await import('./agentRecoverySync')
  mocks.load.mockImplementation(async () => useAgent.setState({ chats: { [ref.id]: chat } }))
  return { useAgent, useSettings, session, sync }
}

async function fullSession() {
  const stores = await setup()
  const first = Array.from({ length: budget.agentSessionTabs() }, (_, i) => ({ id: 'draft-' + i, root }))
  const extra = { id: 'extra', root }
  mocks.tabs = []
  mocks.openTabs = [...first, extra]
  mocks.active = first[0].id
  const drafts = Object.fromEntries(first.map(tab => [tab.id, { text: 'draft ' + tab.id, mentions: [] }]))
  stores.useAgent.setState({
    chats: Object.fromEntries(mocks.openTabs.map(tab => [tab.id, { ...chat, id: tab.id }])),
    chatDrafts: drafts,
  })
  await stores.session.restoreAgentChats()
  stores.session.installAgentBridge()
  const { agentBridge } = await import('./agentBridge')
  await stores.session.flushAgentTabs()
  return { ...stores, agentBridge, first, extra, drafts }
}

it('keeps full recovery slots stable on focus changes, then saves waiting work when a slot opens', async () => {
  const { first, extra, drafts, session, sync, useAgent, agentBridge } = await fullSession()
  mocks.active = extra.id
  await session.flushAgentTabs()
  expect(mocks.saveTabs).toHaveBeenLastCalledWith(root, first, null)
  const draft = { text: 'private', mentions: [] }
  useAgent.setState({ chatDrafts: { ...drafts, [extra.id]: draft } })
  sync.rememberComposerRange(extra.id, draft.text, 5, 1)
  useAgent.setState({ queues: { [extra.id]: work.queue }, pausedQueues: { [extra.id]: true } })
  await vi.advanceTimersByTimeAsync(500)
  expect(sync.useAgentRecoveryFailures.getState()).toEqual(new Map([[extra.id, { root, reason: 'capacity' }]]))
  expect(sync.retryAgentWork(extra.id, root)).toBeUndefined()
  expect(mocks.toast).toHaveBeenCalledExactlyOnceWith('agent.recovery.capacity', 'warning',
    expect.objectContaining({ label: 'agent.tasks.center' }))
  await agentBridge.flushBeforeInstall()
  expect(agentBridge.restartBlocker()).toBe('work')
  expect(readAgentWork(extra.id, root)).toBeUndefined()
  for (const tab of first) expect(readAgentWork(tab.id, root)?.draft).toEqual(drafts[tab.id])

  const remaining = { ...drafts }
  delete remaining[first[0].id]
  useAgent.setState({ chatDrafts: { ...remaining, [extra.id]: draft } })
  await vi.advanceTimersByTimeAsync(500)
  expect(mocks.saveTabs).toHaveBeenLastCalledWith(root, [...first.slice(1), extra], extra.id)
  expect(readAgentWork(first[0].id, root)).toBeUndefined()
  expect(readAgentWork(extra.id, root)).toEqual({
    draft, selection: { anchor: 5, head: 1 }, queue: work.queue, paused: true,
  })
  expect(sync.useAgentRecoveryFailures.getState().size).toBe(0)
  expect(agentBridge.restartBlocker()).toBeNull()
  expect(mocks.send).not.toHaveBeenCalled()
})

it('promotes a background queue without a tab change and waits for the updated native tab list', async () => {
  const { first, extra, drafts, useAgent, agentBridge } = await fullSession()
  await agentBridge.flushBeforeInstall()
  const remaining = { ...drafts }
  delete remaining[first[1].id]
  useAgent.setState({ chatDrafts: remaining, queues: { [extra.id]: work.queue } })
  expect(agentBridge.restartBlocker()).toBe('session')
  expect(readAgentWork(extra.id, root)?.queue).toEqual(work.queue)
  mocks.saveTabs.mockRejectedValueOnce(new Error('cannot save tabs'))
  await agentBridge.flushBeforeInstall()
  expect(agentBridge.restartBlocker()).toBe('session')
  await agentBridge.flushBeforeInstall()
  expect(agentBridge.restartBlocker()).toBeNull()
  expect(mocks.send).not.toHaveBeenCalled()
})

it('does not accept a late save acknowledgement after the latest session write fails', async () => {
  const { session, agentBridge } = await fullSession()
  let finish!: () => void
  mocks.saveTabs.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve }))
  const earlier = session.flushAgentTabs()
  mocks.saveTabs.mockRejectedValueOnce(new Error('session unavailable'))
  await agentBridge.flushBeforeInstall()
  finish()
  await earlier
  expect(agentBridge.restartBlocker()).toBe('session')
  await agentBridge.flushBeforeInstall()
  expect(agentBridge.restartBlocker()).toBeNull()
})

it('does not recreate manually cleared copies on focus, and restores ordinary tab priority on opt-out', async () => {
  const { session, sync, useAgent, useSettings, first, extra, drafts } = await fullSession()
  useAgent.setState({ chatDrafts: { ...drafts, [extra.id]: { text: 'private', mentions: [] } } })
  expect(sync.useAgentRecoveryFailures.getState().size).toBe(1)
  sync.clearSavedAgentWork()
  mocks.active = extra.id
  await session.flushAgentTabs()
  mocks.active = first[0].id
  await session.flushAgentTabs()
  expect(sync.useAgentRecoveryFailures.getState().size).toBe(0)
  for (const { id } of mocks.openTabs) expect(readAgentWork(id, root)).toBeUndefined()
  useAgent.setState({ chatDrafts: { ...drafts, [extra.id]: { text: 'edited', mentions: [] } } })
  await vi.advanceTimersByTimeAsync(500)
  expect(readAgentWork(extra.id, root)?.draft?.text).toBe('edited')
  for (const { id } of first) expect(readAgentWork(id, root)).toBeUndefined()
  useSettings.setState({ agentRecovery: false })
  await session.flushAgentTabs()
  expect(mocks.saveTabs).toHaveBeenLastCalledWith(root, first, first[0].id)
  expect(readAgentWork(extra.id, root)).toBeUndefined()
  expect(useAgent.getState().chatDrafts[extra.id].text).toBe('edited')
})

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

it('loads transcripts concurrently and opens tabs in saved order when the first read finishes last', async () => {
  const { useAgent, session } = await setup()
  mocks.tabs = [ref, { id: 'chat-b', root }, { id: 'chat-c', root }]
  let finish!: () => void
  const first = new Promise<void>(resolve => { finish = resolve })
  mocks.load.mockImplementation(async (id: string) => {
    if (id === ref.id) await first
    useAgent.setState(s => ({ chats: { ...s.chats, [id]: { ...chat, id } } }))
  })
  const restoring = session.restoreAgentChats()
  await vi.advanceTimersByTimeAsync(0)
  expect(mocks.load).toHaveBeenCalledTimes(budget.restoreConcurrency())
  expect(mocks.open).not.toHaveBeenCalled()
  finish()
  await restoring
  expect(mocks.open.mock.calls.map(([id]) => id)).toEqual(mocks.tabs.map(tab => tab.id))
  expect(mocks.activate).toHaveBeenLastCalledWith('chat:chat-a')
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

it('recovers the secondary window project without pruning another project’s saved work', async () => {
  mocks.primary = false
  writeAgentWork('another', '/worktree', work)
  const { session, useAgent, sync } = await setup()
  await session.restoreAgentChats()
  await session.flushAgentTabs()
  expect(mocks.load).toHaveBeenCalledWith(ref.id, root)
  expect(mocks.saveTabs).toHaveBeenLastCalledWith(root, [ref], ref.id)
  expect(readAgentWork('another', '/worktree')).toEqual(work)
  expect(useAgent.getState().pausedQueues[ref.id]).toBe(true)
  expect(session.agentWorkProtected()).toBe(true)
  sync.clearSavedAgentWork()
  expect(session.agentWorkProtected()).toBe(false)
  expect(mocks.send).not.toHaveBeenCalled()
})

it('preserves queued work during a project handoff and restores it paused with a cached transcript', async () => {
  const { session, useAgent } = await setup()
  await session.restoreAgentChats()
  await session.flushAgentTabs()
  session.suspendAgentSession(true)
  useAgent.setState({ chatDrafts: {}, queues: {}, pausedQueues: {} })
  await vi.advanceTimersByTimeAsync(1500)
  expect(readAgentWork(ref.id, root)).toEqual(work)
  await session.restoreAgentChats()
  expect(useAgent.getState().chatDrafts[ref.id]).toEqual(work.draft)
  expect(useAgent.getState().pausedQueues[ref.id]).toBe(true)
  expect(mocks.send).not.toHaveBeenCalled()
})

it('rejects late transcripts from a previous project lifetime', async () => {
  const { session, useAgent } = await setup()
  let finish!: () => void
  const wait = new Promise<void>(resolve => { finish = resolve })
  mocks.load.mockImplementationOnce(async () => {
    await wait
    useAgent.setState({ chats: { [ref.id]: chat } })
  })
  const restoring = session.restoreAgentChats()
  await vi.advanceTimersByTimeAsync(0)
  session.suspendAgentSession(true)
  finish()
  await restoring
  expect(mocks.open).not.toHaveBeenCalled()
  expect(useAgent.getState().chatDrafts[ref.id]).toBeUndefined()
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
  const { session, useAgent, useSettings } = await setup()
  await session.restoreAgentChats()
  session.installAgentBridge()
  const { agentBridge } = await import('./agentBridge')
  mocks.toast.mockClear()
  await agentBridge.flushBeforeInstall()
  vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => { throw new Error('quota') })
  useAgent.setState({ chatDrafts: { [ref.id]: { text: 'late edit', mentions: [] } } })
  expect(agentBridge.restartBlocker()).toBe('work')
  expect(agentBridge.restartBlocker()).toBe('work')
  expect(mocks.toast).not.toHaveBeenCalled()
  await agentBridge.flushBeforeInstall()
  expect(agentBridge.restartBlocker()).toBeNull()
  expect(readAgentWork(ref.id, root)?.draft?.text).toBe('late edit')
  useSettings.setState({ agentRecovery: false })
  expect(agentBridge.restartBlocker()).toBeNull()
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
  const expectedKeys = ['tide.agent.recovery.v1:' + ref.id]
  if (action === 'clear' || action === 'opt-out') expectedKeys.push('tide.agent.recovery.clear')
  expect(write.mock.calls.map(([key]) => key)).toEqual(expectedKeys)
  expect(readAgentWork(ref.id, root)).toBeUndefined()
})

it('keeps the tab chosen while a transcript is loading', async () => {
  const { useAgent, session } = await setup()
  mocks.load.mockImplementation(async () => {
    mocks.active = 'user-choice'
    useAgent.setState({ chats: { [ref.id]: chat } })
  })
  await session.restoreAgentChats()
  expect(mocks.open).toHaveBeenCalledWith(ref.id, root, chat.title, true)
  expect(mocks.activate).not.toHaveBeenCalled()
})
