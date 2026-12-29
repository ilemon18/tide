// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
const { state, addContext } = vi.hoisted(() => ({
  state: {
    canNavigate: vi.fn((_direction: string) => false), navigate: vi.fn(),
    openRecentFile: vi.fn(), setActivityView: vi.fn(), patch: vi.fn(),
    notificationCenterEnabled: true, terminalEnabled: true, gitEnabled: true,
    historyOpen: false, agentEnabled: true, activeGroupId: 'primary', activeId: 'terminal', visible: true,
    tabs: [] as Array<{ id: string; kind: string; pinned?: boolean; dirty?: boolean }>,
    chats: {} as Record<string, { status: string }>, shortcutOverrides: {} as Record<string, string[]> }, addContext: vi.fn(),
}))
vi.mock('./actions', () => ({ closeWorkspaceDialog: vi.fn(), newEntry: vi.fn(), newWindow: vi.fn(),
  openFolderDialog: vi.fn(), openSettings: vi.fn(), openTerminalHere: vi.fn(), removeRoot: vi.fn(), toggleTerminal: vi.fn() }))
vi.mock('../store/tabs', () => ({ useTabs: { getState: () => state }, groupTabs: (tabs: unknown[], group: { order?: string[] }) =>
  (group?.order ?? []).map(id => tabs.find((tab: unknown) => (tab as { id: string }).id === id)).filter(Boolean) }))
vi.mock('../store/ui', () => ({ useUi: { getState: () => state } }))
vi.mock('../store/settings', () => ({ useSettings: { getState: () => state } }))
vi.mock('../store/git', () => ({ useGit: { getState: () => ({}) } }))
vi.mock('../store/workspace', () => ({ activeRoot: () => ({ id: '/repo' }), useWorkspace: { getState: () => ({}) } }))
vi.mock('../store/terminal', () => ({ terminalFocused: () => false, useTerminal: { getState: () => state } }))
vi.mock('../store/search', () => ({ useSearch: { getState: () => ({}) } }))
vi.mock('../store/agent', () => ({ useAgent: { getState: () => ({ addContext, chats: state.chats }) } }))
import { editorSelections } from '../editor/selectionRegistry'
import { terminalSelections } from './terminalSelection'
import { buildCommands, commandAvailable } from './commands'
import { agentBridge } from './agentBridge'
import { registerCommandHandlers } from './commandRuntime'
const disposers: Array<() => void> = []
afterEach(() => {
  disposers.splice(0).forEach(dispose => dispose())
  state.canNavigate.mockReturnValue(false)
  state.terminalEnabled = state.gitEnabled = true
  state.notificationCenterEnabled = true
  state.historyOpen = false
  state.agentEnabled = true
  state.tabs = []
  state.activeId = 'terminal'
  state.chats = {}
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

it('retains editor and terminal source snapshots while the command palette takes focus', () => {
  let text = 'captured'
  const read = () => ({ root: '/repo', attachments: [{ id: text, kind: 'terminal-selection' as const,
    sourceRoot: '/repo', capturedAt: 1, text, label: 'Terminal', startupRel: '' }] })
  disposers.push(editorSelections.register('primary', read, () => true), terminalSelections.register('terminal', read, () => true))
  const commands = buildCommands()
  text = 'changed'
  commands.find(command => command.id === 'agent.context.refactor')!.run()
  expect(addContext).toHaveBeenLastCalledWith('/repo', expect.arrayContaining([expect.objectContaining({ text: 'captured' })]), 'refactor')
  commands.find(command => command.id === 'agent.context.terminal')!.run()
  expect(addContext).toHaveBeenLastCalledWith('/repo', expect.arrayContaining([expect.objectContaining({ text: 'captured' })]))
})

it('omits context commands when there is no selection or AI is disabled', () => {
  expect(buildCommands().some(command => command.id.startsWith('agent.context.'))).toBe(false)
  state.agentEnabled = false
  disposers.push(editorSelections.register('primary', () => ({ root: '/repo', attachments: [] }), () => true))
  expect(buildCommands().some(command => command.id.startsWith('agent.context.'))).toBe(false)
})

it('uses the current task center handlers even if attention changes while the palette is open', () => {
  expect(commandAvailable('agent.tasks')).toBe(false)
  const open = vi.fn(), oldTarget = vi.fn(), newTarget = vi.fn()
  const remove = registerCommandHandlers({
    'agent.tasks': { run: open }, 'agent.nextTask': { run: oldTarget },
  })
  disposers.push(remove)
  const palette = buildCommands()
  palette.find(command => command.id === 'agent.tasks')!.run()
  expect(open).toHaveBeenCalledOnce()
  const next = palette.find(command => command.id === 'agent.nextTask')!
  remove()
  expect(commandAvailable('agent.nextTask')).toBe(false)
  disposers.push(registerCommandHandlers({ 'agent.nextTask': { run: newTarget } }))
  next.run()
  expect(newTarget).toHaveBeenCalledOnce()
  expect(oldTarget).not.toHaveBeenCalled()
  state.agentEnabled = false
  expect(commandAvailable('agent.nextTask')).toBe(false)
})

it('retains a runtime action captured before palette autofocus and reads current key labels', () => {
  let focused = true
  const clear = vi.fn()
  disposers.push(registerCommandHandlers({ 'terminal.clear': { available: () => focused, run: clear } }))
  const commands = buildCommands()
  focused = false
  commands.find(command => command.id === 'terminal.clear')!.run()
  expect(clear).toHaveBeenCalledTimes(1)
  state.shortcutOverrides = { 'agent.ask': [] }
  expect(buildCommands(true).find(command => command.id === 'agent.ask')!.shortcut).toBe('')
  state.shortcutOverrides = {}
})

it('blocks close commands while the active chat is running', () => {
  state.tabs = [{ id: 'chat:one', kind: 'chat', pinned: false, dirty: false }]
  state.activeId = 'chat:one'
  state.chats = { one: { status: 'running' } }
  expect(commandAvailable('tab.close')).toBe(false)
  expect(commandAvailable('tab.closeCurrent')).toBe(false)
  expect(buildCommands().some(command => command.id === 'tab.close')).toBe(false)
})

it('offers Close Unmodified only when something besides the protected chat can close', () => {
  state.tabs = [{ id: 'chat:one', kind: 'chat' }]
  state.activeId = 'chat:one'
  state.chats = { one: { status: 'running' } }
  vi.spyOn(agentBridge, 'unsentWork').mockReturnValue({ queue: [{}] })
  expect(commandAvailable('tab.closeUnmodified')).toBe(false)
  state.tabs.push({ id: 'file', kind: 'file' })
  expect(commandAvailable('tab.closeUnmodified')).toBe(true)
  expect(commandAvailable('tab.closeAll')).toBe(false)
})

it('blocks bulk close commands when their target set contains a running chat', () => {
  state.tabs = [
    { id: 'file', kind: 'file', pinned: false, dirty: false },
    { id: 'chat:one', kind: 'chat', pinned: false, dirty: false },
  ]
  state.activeId = 'file'
  state.chats = { one: { status: 'running' } }
  expect(commandAvailable('tab.closeAll')).toBe(false)
  expect(commandAvailable('tab.closeUnmodified')).toBe(false)
  expect(commandAvailable('tab.closeRight')).toBe(false)
})


it('keeps workspace commands available while the history drawer is open', () => {
  state.historyOpen = true
  state.tabs = [{ id: 'file', kind: 'file', pinned: false, dirty: false }]
  state.activeId = 'file'
  const find = vi.fn()
  disposers.push(registerCommandHandlers({
    'editor.find': { available: () => true, run: find },
    'context.openOrLatest': { available: () => true, run: vi.fn() },
    'terminal.clear': { available: () => true, run: vi.fn() },
  }))
  for (const id of ['editor.find', 'view.explorer', 'agent.ask', 'tab.closeCurrent', 'file.save', 'context.openOrLatest', 'terminal.clear']) {
    expect(commandAvailable(id)).toBe(true)
  }
  buildCommands().find(command => command.id === 'editor.find')!.run()
  expect(find).toHaveBeenCalledOnce()
})

it('returns from Git Graph with the Explorer shortcut and leaves ordinary editors in place', () => {
  buildCommands().find(command => command.id === 'view.explorer')!.run()
  expect(state.openRecentFile).not.toHaveBeenCalled()
  state.activeId = 'git-graph:/repo'
  buildCommands().find(command => command.id === 'view.explorer')!.run()
  expect(state.openRecentFile).toHaveBeenCalledExactlyOnceWith('/repo')
  expect(state.setActivityView).toHaveBeenLastCalledWith('explorer')
  expect(state.patch).toHaveBeenLastCalledWith({ sidebarVisible: true })
})

it('offers available navigation directions in the palette', () => {
  state.canNavigate.mockImplementation(direction => direction === 'back')
  const commands = buildCommands()
  expect(commands.some(command => command.id === 'view.forward')).toBe(false)
  commands.find(command => command.id === 'view.back')!.run()
  expect(state.navigate).toHaveBeenCalledExactlyOnceWith('back')
})

it('omits the retired focus command and respects notification settings in the palette and shortcut dispatch', () => {
  expect(commandAvailable('view.focus')).toBe(false)
  expect(commandAvailable('view.notifications')).toBe(true)
  state.notificationCenterEnabled = false
  expect(commandAvailable('view.notifications')).toBe(false)
  expect(buildCommands().filter(c => ['view.focus', 'view.notifications'].includes(c.id))).toEqual([])
})

it('gates module commands but keeps existing terminal sessions reachable', () => {
  state.gitEnabled = state.terminalEnabled = false
  for (const id of ['view.git', 'git.push', 'blame.toggle', 'view.panel', 'terminal.new', 'terminal.services']) {
    expect(commandAvailable(id)).toBe(false)
  }
  state.tabs = [{ id: 'terminal', kind: 'terminal' }]
  expect(commandAvailable('view.panel')).toBe(true)
  expect(commandAvailable('terminal.new')).toBe(false)
})
