import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentDraft } from './agentCommand'
import type { AgentQueuedMessage } from '../store/agent'

const mocks = vi.hoisted(() => ({
  remove: vi.fn().mockResolvedValue(undefined),
  stop: vi.fn().mockResolvedValue(undefined),
  forget: vi.fn(),
  discard: vi.fn(),
  drafts: {} as Record<string, AgentDraft>,
  queues: {} as Record<string, AgentQueuedMessage[]>,
  deleting: {} as Record<string, boolean>,
  tabs: [] as Array<{ id: string }>,
}))

vi.mock('./ipc', () => ({
  api: {
    agentMenuBarRemove: mocks.remove,
    agentTabsSave: vi.fn().mockResolvedValue(undefined),
  },
}))
vi.mock('../store/agent', () => ({
  chatTabId: (id: string) => `chat:${id}`,
  useAgent: {
    getState: () => ({
      deletingChats: mocks.deleting,
      chatDrafts: mocks.drafts,
      queues: mocks.queues,
      discardUnsentWork: mocks.discard,
      stop: mocks.stop,
      forgetChat: mocks.forget,
    }),
  },
}))
vi.mock('../store/settings', () => ({
  useSettings: { getState: () => ({ agentEnabled: true }) },
}))
vi.mock('../store/tabs', () => ({
  useTabs: { getState: () => ({ tabs: mocks.tabs }) },
}))
vi.mock('../store/workspace', () => ({
  IS_PRIMARY_WINDOW: true,
  useWorkspace: { getState: () => ({ roots: [] }) },
}))

import { agentBridge } from './agentBridge'
import { installAgentBridge } from './agentSession'

describe('agent tab close bridge', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    mocks.deleting = {}
    mocks.drafts = {}
    mocks.queues = {}
    mocks.tabs = []
    installAgentBridge()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('protects quote-only drafts and queued controls even without local recovery', () => {
    mocks.drafts.one = { text: '', mentions: [] }
    mocks.queues.one = []
    expect(agentBridge.unsentWork('one')).toBeUndefined()
    mocks.drafts.one = { text: '', mentions: [], quote: { messageId: 'a', author: 'assistant', text: 'old' } }
    expect(agentBridge.unsentWork('one')?.draft).toBe(mocks.drafts.one)
    mocks.queues.one = [{ id: 'reset', action: 'reset-chat', text: '/new', mentions: [] }]
    expect(agentBridge.unsentWork('one')?.queue).toBe(mocks.queues.one)
    delete mocks.drafts.one
    expect(agentBridge.unsentWork('one')?.queue).toBe(mocks.queues.one)
    expect(agentBridge.unsentWork('other')).toBeUndefined()
  })

  it('discards unsent work immediately while a quick reopen retains the transcript', () => {
    agentBridge.onTabClosed('chat-one')
    expect(mocks.discard).toHaveBeenCalledExactlyOnceWith('chat-one')
    mocks.tabs = [{ id: 'chat:chat-one' }]
    vi.runAllTimers()
    expect(mocks.forget).not.toHaveBeenCalled()
  })

  it('removes the menu-bar row immediately when the last chat tab closes', () => {
    agentBridge.onTabClosed('chat-one')
    expect(mocks.remove).toHaveBeenCalledWith('chat-one', expect.any(Number))
    expect(mocks.stop).toHaveBeenCalledWith('chat-one')
  })

  it('still removes the row when deletion already owns the chat', () => {
    mocks.deleting = { 'chat-gone': true }
    agentBridge.onTabClosed('chat-gone')
    expect(mocks.remove).toHaveBeenCalledWith('chat-gone', expect.any(Number))
    expect(mocks.stop).not.toHaveBeenCalled()
    expect(mocks.discard).not.toHaveBeenCalled()
  })
})
