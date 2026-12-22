import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  remove: vi.fn().mockResolvedValue(undefined),
  stop: vi.fn().mockResolvedValue(undefined),
  forget: vi.fn(),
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
    mocks.tabs = []
    installAgentBridge()
  })

  afterEach(() => {
    vi.useRealTimers()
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
  })
})
