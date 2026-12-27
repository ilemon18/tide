// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { startWelcomeSession, useAppStartup } from './useAppStartup'

const startup = vi.hoisted(() => ({
  primary: true,
  workspaces: vi.fn<() => Promise<string[]>>(),
  init: vi.fn<() => Promise<void>>(),
  opened: [] as string[],
  arm: vi.fn(),
  unsubscribe: vi.fn(),
  unlisten: vi.fn(),
}))

vi.mock('@tauri-apps/api/event', () => ({ listen: async () => startup.unlisten }))
vi.mock('../store/workspace', () => ({
  get IS_PRIMARY_WINDOW() { return startup.primary },
  useWorkspace: { getState: () => ({ initSession: startup.init, roots: [] }) },
}))
vi.mock('../store/tabs', () => ({
  useTabs: { getState: () => ({ tabs: [] }), subscribe: () => startup.unsubscribe },
}))
vi.mock('../store/terminal', () => ({ setupPtyEvents: vi.fn() }))
vi.mock('../store/watcher', () => ({ setupFsEvents: vi.fn() }))
vi.mock('../store/agentVerification', () => ({ reconcileVerifications: vi.fn() }))
vi.mock('../editor/openState', () => ({ ensureEditorState: vi.fn() }))
vi.mock('./memory', () => ({ installMemoryLifecycle: vi.fn() }))
vi.mock('./agentEvents', () => ({ installAgentEvents: vi.fn() }))
vi.mock('./agentSession', () => ({
  installAgentBridge: vi.fn(),
  restoreAgentChats: async () => { startup.opened.push('chats') },
}))
vi.mock('./editorSession', () => ({ installEditorSession: vi.fn(), armEditorSession: startup.arm }))
vi.mock('./ipc', () => ({ api: {
  startTarget: async () => ({ roots: [], file: 'launch.ts' }),
  takePendingOpenWorkspaces: startup.workspaces,
  takePendingOpenFiles: async () => ['queued.ts'],
} }))
vi.mock('./actions', () => ({
  openWorkspace: async (path: string) => { startup.opened.push(path) },
  openFilePath: async (path: string) => { startup.opened.push(path) },
}))

beforeEach(() => {
  vi.clearAllMocks()
  startup.primary = true
  startup.opened.length = 0
  startup.workspaces.mockResolvedValue(['/repo'])
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it('reveals a slow startup without enabling session writes or losing queued opens', async () => {
  vi.useFakeTimers()
  let resume!: () => void
  startup.init.mockReturnValue(new Promise<void>(resolve => { resume = resolve }))
  expect(startWelcomeSession('?welcome')).toBeUndefined()
  const view = renderHook(() => useAppStartup())
  expect(view.result.current).toBe(false)

  act(() => { vi.advanceTimersByTime(1500) })
  expect(view.result.current).toBe(true)
  expect(startup.arm).not.toHaveBeenCalled()
  expect(startup.opened).toEqual([])

  await act(async () => { resume() })
  expect(startup.opened).toEqual(['chats', '/repo', 'launch.ts', 'queued.ts'])
  expect(startup.arm).toHaveBeenCalledOnce()
  expect(startup.init).toHaveBeenCalledOnce()

  view.unmount()
  expect(startup.unsubscribe).toHaveBeenCalledOnce()
  expect(startup.unlisten).toHaveBeenCalledTimes(2)
})

it('reveals an explicit welcome window once recents load while pending opens still gate writes', async () => {
  startup.primary = false
  expect(startWelcomeSession('')).toBeUndefined() // A file may already be queued.
  expect(startWelcomeSession('?welcome&open=/project')).toBeUndefined()
  expect(startup.init).not.toHaveBeenCalled()

  let loadRecents!: () => void
  let drain!: (paths: string[]) => void
  startup.init.mockReturnValue(new Promise<void>(resolve => { loadRecents = resolve }))
  startup.workspaces.mockReturnValue(new Promise<string[]>(resolve => { drain = resolve }))
  const session = startWelcomeSession('?welcome')
  expect(startup.init).toHaveBeenCalledOnce()
  const view = renderHook(() => useAppStartup(session))
  expect(view.result.current).toBe(false)

  await act(async () => { loadRecents() })
  expect(view.result.current).toBe(true)
  expect(startup.init).toHaveBeenCalledOnce()
  expect(startup.arm).not.toHaveBeenCalled()

  await act(async () => { drain(['/repo']) })
  expect(startup.opened).toEqual(['chats', '/repo', 'queued.ts'])
  expect(startup.arm).toHaveBeenCalledOnce()
})
