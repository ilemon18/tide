// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest'
import type { Tab } from '../store/tabs'
import type { Session } from './ipc'
import { projectSession } from './editorSessionProject'
import { installProjectSession, restoreProjectSession } from './editorSessionLifecycle'

const f = vi.hoisted(() => ({
  owner: { id: '/repo', lifetime: Symbol('first') },
  tabs: [] as Tab[], groups: [], doc: { text: 'draft' },
  load: vi.fn<(root: string) => Promise<Session>>(),
  restoreTabs: vi.fn(), chats: vi.fn(), launch: vi.fn(), restoreScratch: vi.fn(), restoreExternal: vi.fn(),
  layout: vi.fn(), protect: vi.fn(), checkpoint: vi.fn(), covered: vi.fn(), detach: vi.fn(), close: vi.fn(),
  stopTerminal: vi.fn(), toast: vi.fn(),
}))

vi.mock('../store/workspace', () => ({
  IS_PRIMARY_WINDOW: false, useWorkspace: { getState: () => ({ roots: [f.owner] }) },
}))
vi.mock('../store/tabs', () => ({
  recoveryDocument: () => f.doc,
  useTabs: { getState: () => ({ tabs: f.tabs, groups: f.groups, activeId: null, restoreUntitledDrafts: f.restoreScratch }) },
}))
vi.mock('../store/terminal', () => ({ useTerminal: { getState: () => ({ closeAll: f.stopTerminal }) } }))
vi.mock('../store/ui', () => ({ useUi: { getState: () => ({ toast: f.toast }) } }))
vi.mock('../i18n', () => ({ t: (key: string) => key }))
vi.mock('./ipc', () => ({ api: { loadSession: f.load } }))
vi.mock('./editorSession', () => ({
  restoreEditorSession: f.restoreTabs, restoreExternalTabs: f.restoreExternal, applyProjectLayout: f.layout,
  armEditorSession: f.launch, flushEditorSession: vi.fn(), protectEditors: f.protect, suspendEditorSession: f.detach,
}))
vi.mock('./agentSession', () => ({
  restoreAgentChats: f.chats, checkpointAgentProject: f.checkpoint,
  agentWorkProtected: f.covered, suspendAgentSession: f.close,
}))

beforeEach(() => {
  vi.clearAllMocks()
  f.owner = { id: '/repo', lifetime: Symbol('project') }
  f.tabs = []
  f.chats.mockResolvedValue(true)
  f.protect.mockReturnValue(true)
  f.covered.mockReturnValue(true)
  installProjectSession()
})

it('loads a secondary window’s claimed project and applies layout only after its chats', async () => {
  const layout = { panes: [], orientation: null, ratio: 0.5, expanded: [], focus: 'primary' as const }
  f.load.mockResolvedValueOnce({
    openRoot: '/repo', roots: [], recent: [], lastWorkspace: null, activeRoot: null, projectLayout: layout,
  })
  await projectSession.reopen!()
  expect(f.load).toHaveBeenCalledWith('/repo')
  expect(f.restoreScratch).toHaveBeenCalledOnce()
  expect(f.restoreExternal).not.toHaveBeenCalled()
  expect(f.chats).toHaveBeenCalledWith(true)
  expect(f.layout).toHaveBeenCalledWith('/repo', layout, true)
  expect(f.layout.mock.invocationCallOrder[0]).toBeGreaterThan(f.chats.mock.invocationCallOrder[0])
  expect(f.launch).toHaveBeenCalledOnce()
})

it('does not apply a delayed layout to a new grant for the same worktree', async () => {
  let resolve!: (value: Session) => void
  f.load.mockReturnValueOnce(new Promise<Session>(done => { resolve = done }))
  const restoring = restoreProjectSession()
  f.owner = { ...f.owner, lifetime: Symbol('opened again') }
  resolve({ openRoot: '/repo', roots: [], recent: [], lastWorkspace: null, activeRoot: null })
  await restoring
  expect(f.restoreTabs).not.toHaveBeenCalled()
  expect(f.chats).not.toHaveBeenCalled()
  expect(f.launch).not.toHaveBeenCalled()
})

it('requires the same text, prompt coverage and owner before detaching project observers', async () => {
  const dirty = [{ kind: 'file', id: 'one', root: '/repo', dirty: true }] as Tab[]
  f.tabs = dirty
  const exit = await projectSession.prepare!('/repo', dirty, true, false)
  expect(exit?.keepFiles).toBe(true)
  expect(exit?.keepChats).toBe(true)
  expect(exit?.unchanged()).toBe(true)
  f.covered.mockReturnValue(false)
  expect(exit?.unchanged()).toBe(false)
  f.covered.mockReturnValue(true)
  f.doc = { text: 'newer' }
  expect(exit?.unchanged()).toBe(false)
  expect(f.detach).not.toHaveBeenCalled()
  const latest = await projectSession.prepare!('/repo', dirty, true, false)
  latest?.detach()
  expect(f.detach).toHaveBeenCalledWith(true)
  expect(f.close).toHaveBeenCalledWith(true)
  expect(f.stopTerminal).toHaveBeenCalledOnce()
  expect(exit?.unchanged()).toBe(false)
})

it('keeps explicit removals outside automatic preservation', async () => {
  const exit = await projectSession.prepare!('/repo', [], true, true)
  expect(exit?.keepFiles).toBe(false)
  expect(exit?.keepChats).toBe(false)
  expect(f.detach).not.toHaveBeenCalled()
})
