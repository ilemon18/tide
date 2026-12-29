// @vitest-environment jsdom
import { stubDragFrames } from '../lib/dragFrameTestUtils'
import React from 'react'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Tab, TabGroup } from '../store/tabs'
import type { AgentChat } from '../store/agent'

const { startDragging } = vi.hoisted(() => ({
  startDragging: vi.fn().mockResolvedValue(undefined),
}))
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ startDragging }) }))
vi.mock('../store/tabs', async () => {
  const { create } = await import('zustand')
  return {
    recoveryDocument: vi.fn(),
    useTabs: create(() => ({
      tabs: [] as Tab[], groups: [] as TabGroup[], activeGroupId: 'primary', splitOrientation: null,
      canNavigate: vi.fn((_direction: string) => false), navigate: vi.fn(),
      formatting: false, save: vi.fn().mockResolvedValue(true), saveAndFormat: vi.fn().mockResolvedValue(true),
      closeIn: vi.fn(), moveTabToGroup: vi.fn(), moveTab: vi.fn(), setActiveGroup: vi.fn(), activate: vi.fn(),
      openUntitled: vi.fn(), promoteTab: vi.fn(), reload: vi.fn(),
      split: vi.fn(), unsplit: vi.fn(), togglePreview: vi.fn(), toggleMarkdownPreview: vi.fn(),
    })),
    groupTabs: (tabs: Tab[], group?: TabGroup) =>
      (group?.order ?? []).flatMap((id) => tabs.filter((tab) => tab.id === id)),
  }
})
const { workspace } = vi.hoisted(() => ({ workspace: {
  favoriteFiles: [] as Array<{ path: string; name: string; addedAt: number }>,
  requestTreeReveal: vi.fn(), addFavoriteFiles: vi.fn().mockResolvedValue(undefined),
  removeFavoriteFile: vi.fn().mockResolvedValue(undefined),
} }))
vi.mock('../store/workspace', () => ({
  useWorkspace: Object.assign((select: (value: typeof workspace) => unknown) => select(workspace), { getState: () => workspace }),
}))
vi.mock('../store/agent', async () => {
  const { create } = await import('zustand')
  return { useAgent: create(() => ({ chats: {} as Record<string, AgentChat>, pages: {} })) }
})
vi.mock('../lib/useShortcut', () => ({ useShortcut: () => '', useShortcutTip: (_id: string, key: string) => key }))
vi.mock('../i18n', () => ({ t: (key: string) => key, useT: () => (key: string) => key }))
vi.mock('./EditorContextActions', () => ({ EditorContextActions: () => null }))
vi.mock('./AgentProviderIcon', () => ({ AgentProviderIcon: () => <span data-provider-icon /> }))
vi.mock('./FileIcon', () => ({ FileIcon: () => <span data-file-icon /> }))
const { contextMenu, confirm, compareDisk, toast } = vi.hoisted(() => ({
  toast: vi.fn(),
  compareDisk: vi.fn(),
  contextMenu: { current: null as { items: Array<{ type?: string; label?: string; disabled?: boolean; onClick?: () => void }> } | null },
  confirm: vi.fn(),
}))
vi.mock('./ContextMenu', () => ({ ContextMenu: (props: { items: Array<{ label: string; disabled?: boolean; onClick?: () => void }> }) => {
  contextMenu.current = props
  return null
} }))
vi.mock('../store/ui', () => ({ useUi: { getState: () => ({ confirm, compareDisk, toast }) } }))
vi.mock('../lib/groupDrop', () => ({ groupUnderPointer: vi.fn(), highlightPane: vi.fn(), insertionIndex: vi.fn() }))
vi.mock('../lib/actions', () => ({ openFileDialog: vi.fn(), revealInExplorer: vi.fn() }))

import { groupUnderPointer, highlightPane, insertionIndex } from '../lib/groupDrop'
import { recoveryDocument, useTabs } from '../store/tabs'
import { useAgent } from '../store/agent'
import { agentBridge } from '../lib/agentBridge'
import { TabBar } from './TabBar'
import { WindowChromeProvider } from './WindowChrome'
import { openFileDialog, revealInExplorer } from '../lib/actions'

const tab = (id: string, kind: Tab['kind'] = 'chat', pinned = false): Tab => ({
  id, kind, pinned, root: '/repo', rel: kind === 'file' ? 'example.ts' : '', name: 'Example',
  dirty: false, readOnly: false, temporary: false, tier: 'full', mtime: 0,
})
const chat = (status: AgentChat['status']): AgentChat => ({
  v: 1, id: 'one', root: '/repo', title: 'Example', provider: 'codex', model: '', effort: '',
  status, sessionId: null, error: null, createdAt: 0, updatedAt: 0, messages: [],
})

beforeEach(() => {
  vi.clearAllMocks()
  contextMenu.current = null
  confirm.mockResolvedValue(true)
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  useTabs.setState({
    tabs: [tab('chat:one'), tab('example', 'file'), tab('chat:pinned', 'chat', true)],
    activeId: 'chat:one',
    groups: [{ id: 'primary', activeId: 'chat:one', order: ['chat:one', 'example', 'chat:pinned'] }],
    activeGroupId: 'primary', splitOrientation: null,
  })
  workspace.favoriteFiles = []
  useAgent.setState({ chats: { one: chat('running'), pinned: { ...chat('running'), id: 'pinned' } }, pages: {} })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  delete (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
})

it('shows saved conversation titles and retains provider icons and execution status', () => {
  const { container } = render(<TabBar groupId="primary" />)
  const item = container.querySelector<HTMLElement>('[data-tab-id="chat:one"]')!
  expect(within(item).getByText('Example')).toBeTruthy()
  expect(item.getAttribute('data-tip')).toBe('Example')
  expect(item.querySelector('[data-provider-icon]')).toBeTruthy()
  expect(within(item).getByRole('img', { name: 'agent.working' })).toBeTruthy()
  expect(within(item).queryByText('agent.tabLabel')).toBeNull()
})

it('switches tabs in the owning pane from the open tab list', () => {
  const { tabs, groups } = useTabs.getState()
  useTabs.setState({
    tabs: [...tabs, { ...tab('other', 'file'), rel: 'other/example.ts' }],
    groups: [{ ...groups[0], order: [...groups[0].order, 'other'] }],
  })
  render(<TabBar groupId="primary" />)
  fireEvent.click(screen.getByRole('button', { name: 'tabs.searchOpen' }))
  expect(contextMenu.current?.items[0].label).toContain('agent.tasks.running')
  expect(contextMenu.current?.items[3].label).toContain('other/example.ts')
  contextMenu.current?.items[1].onClick?.()
  expect(useTabs.getState().activate).toHaveBeenCalledWith('example', 'primary')
})

it('promotes a file tab and reveals it centred in the explorer on double-click', () => {
  const { container } = render(<TabBar groupId="primary" />)
  const item = container.querySelector<HTMLElement>('[data-tab-id="example"]')!
  fireEvent.doubleClick(item, { clientX: 40, clientY: 10 })
  expect(useTabs.getState().promoteTab).toHaveBeenCalledWith('example')
  expect(revealInExplorer).toHaveBeenCalledWith('/repo', 'example.ts', false, { center: true })
})

it('does not reveal external tabs', () => {
  useTabs.setState({
    tabs: [{ ...tab('outside', 'file'), external: true, root: '/outside/file.ts', rel: '' }],
    groups: [{ id: 'primary', activeId: 'outside', order: ['outside'] }],
  })
  const { container } = render(<TabBar groupId="primary" />)
  fireEvent.doubleClick(container.querySelector<HTMLElement>('[data-tab-id="outside"]')!)
  expect(revealInExplorer).not.toHaveBeenCalled()
})

it('falls back to new chat and updates its label and tooltip when the title changes or resets', () => {
  useTabs.setState({ tabs: useTabs.getState().tabs.map((item) =>
    item.id === 'chat:one' ? { ...item, name: '' } : item) })
  const { container } = render(<TabBar groupId="primary" />)
  const item = container.querySelector<HTMLElement>('[data-tab-id="chat:one"]')!
  expect(within(item).getByText('agent.newChat')).toBeTruthy()
  expect(item.getAttribute('data-tip')).toBe('agent.newChat')

  act(() => useTabs.setState({ tabs: useTabs.getState().tabs.map((current) =>
    current.id === 'chat:one' ? { ...current, name: 'Fix login failure' } : current) }))
  expect(within(item).getByText('Fix login failure')).toBeTruthy()
  expect(within(item).queryByText('agent.newChat')).toBeNull()
  expect(item.getAttribute('data-tip')).toBe('Fix login failure')

  act(() => useTabs.setState({ tabs: useTabs.getState().tabs.map((current) =>
    current.id === 'chat:one' ? { ...current, name: '' } : current) }))
  expect(within(item).getByText('agent.newChat')).toBeTruthy()
  expect(item.getAttribute('data-tip')).toBe('agent.newChat')
})

it.each(['idle', 'error', 'cancelled'] as const)('restores closing when a running agent becomes %s', (status) => {
  const { container } = render(<TabBar groupId="primary" />)
  const item = container.querySelector<HTMLElement>('[data-tab-id="chat:one"]')!
  expect(within(item).queryByRole('button', { name: 'tabs.closeTip' })).toBeNull()
  expect(within(item).getByRole('img', { name: 'agent.working' })).toBeTruthy()
  fireEvent.mouseEnter(item)
  fireEvent.focus(item)
  expect(within(item).queryByRole('button')).toBeNull()

  // A live store update must reach the memoized tab without rerendering its parent.
  act(() => useAgent.setState({ chats: { ...useAgent.getState().chats, one: chat(status) } }))
  expect(within(item).getByText('Example')).toBeTruthy()
  expect(item.getAttribute('data-tip')).toBe('Example')
  fireEvent.click(within(item).getByRole('button', { name: 'tabs.closeTip' }))
  expect(useTabs.getState().closeIn).toHaveBeenCalledWith('chat:one', 'primary')
  act(() => useAgent.setState({ chats: { ...useAgent.getState().chats, one: chat('running') } }))
  expect(within(item).queryByRole('button')).toBeNull()
})

it('keeps ordinary files closable and pinned agents pinned', () => {
  const { container } = render(<TabBar groupId="primary" />)
  const file = container.querySelector<HTMLElement>('[data-tab-id="example"]')!
  fireEvent.click(within(file).getByRole('tab'))
  expect(useTabs.getState().activate).toHaveBeenCalledWith('example', 'primary')
  expect(useTabs.getState().closeIn).not.toHaveBeenCalled()
  fireEvent.click(within(file).getByRole('button', { name: 'tabs.closeTip' }))
  expect(useTabs.getState().closeIn).toHaveBeenCalledWith('example', 'primary')
  const pinned = container.querySelector<HTMLElement>('[data-tab-id="chat:pinned"]')!
  expect(within(pinned).queryByRole('button')).toBeNull()
  expect(pinned.querySelector('[data-tip="tabs.pinnedTip"]')).toBeTruthy()
  act(() => useAgent.setState({ chats: { ...useAgent.getState().chats, pinned: { ...chat('idle'), id: 'pinned' } } }))
  expect(within(pinned).queryByRole('button')).toBeNull()
})

it('keeps inactive running agents protected and missing sessions closable until hydrated', () => {
  useTabs.setState({ groups: [{ id: 'primary', activeId: 'example', order: ['chat:one', 'example'] }] })
  useAgent.setState({ chats: {} })
  const { container } = render(<TabBar groupId="primary" />)
  const item = container.querySelector<HTMLElement>('[data-tab-id="chat:one"]')!
  expect(within(item).getByRole('button', { name: 'tabs.closeTip' })).toBeTruthy()
  act(() => useAgent.setState({ chats: { one: chat('running') } }))
  expect(within(item).queryByRole('button')).toBeNull()
  expect(screen.getByRole('img', { name: 'agent.working' })).toBeTruthy()
})

it('disables Close Unmodified when only an unsent draft is open', () => {
  useTabs.setState({
    tabs: [tab('chat:one')],
    groups: [{ id: 'primary', activeId: 'chat:one', order: ['chat:one'] }],
  })
  useAgent.setState({ chats: { one: chat('idle') } })
  vi.spyOn(agentBridge, 'unsentWork').mockReturnValue({ draft: {} })
  const { container } = render(<TabBar groupId="primary" />)
  const item = container.querySelector<HTMLElement>('[data-tab-id="chat:one"]')!
  fireEvent.contextMenu(item, { clientX: 20, clientY: 20 })
  const items = contextMenu.current!.items
  expect(items.find(entry => entry.label === 'tabs.closeUnmodified')?.disabled).toBe(true)
  expect(items.find(entry => entry.label === 'tabs.close')?.disabled).toBeFalsy()
})

it('disables bulk close actions when the only neighbours are pinned', () => {
  const tabs = [tab('left', 'file', true), tab('example', 'file'), tab('right', 'file', true)]
  useTabs.setState({ tabs, groups: [{ id: 'primary', activeId: 'example', order: tabs.map(item => item.id) }] })
  const { container } = render(<TabBar groupId="primary" />)
  fireEvent.contextMenu(container.querySelector<HTMLElement>('[data-tab-id="example"]')!)
  for (const label of ['tabs.closeLeft', 'tabs.closeRight', 'tabs.closeOthers']) {
    expect(contextMenu.current!.items.find(entry => entry.label === label)?.disabled).toBe(true)
  }
})

it('disables context-menu closes that would remove a running Agent tab', () => {
  const { container } = render(<TabBar groupId="primary" />)
  const item = container.querySelector<HTMLElement>('[data-tab-id="chat:one"]')!
  fireEvent.contextMenu(item, { clientX: 20, clientY: 20 })
  const items = contextMenu.current!.items
  expect(items.find(entry => entry.label === 'tabs.close')?.disabled).toBe(true)
  expect(items.find(entry => entry.label === 'tabs.closeAll')?.disabled).toBe(true)
  act(() => useAgent.setState({ chats: { one: chat('idle') } }))
  expect(contextMenu.current!.items.find(entry => entry.label === 'tabs.close')?.disabled).toBe(false)
  expect(items.find(entry => entry.label === 'tabs.closeUnmodified')?.disabled).toBe(true)
})

it('adds file favorite and save actions to a file tab context menu', () => {
  const { container } = render(<TabBar groupId="primary" />)
  fireEvent.contextMenu(container.querySelector<HTMLElement>('[data-tab-id="example"]')!, { clientX: 20, clientY: 20 })

  const items = contextMenu.current!.items
  items.find(entry => entry.label === 'favorites.addCurrent')?.onClick?.()
  items.find(entry => entry.label === 'common.save')?.onClick?.()
  items.find(entry => entry.label === 'tabs.saveWithoutFormatting')?.onClick?.()
  items.find(entry => entry.label === 'tabs.saveAndFormat')?.onClick?.()

  expect(workspace.addFavoriteFiles).toHaveBeenCalledWith(['/repo/example.ts'])
  expect(useTabs.getState().save).toHaveBeenCalledWith('example')
  expect(useTabs.getState().save).toHaveBeenCalledWith('example', { skipFormatting: true })
  expect(useTabs.getState().saveAndFormat).toHaveBeenCalledWith('example')
})

it('blocks middle-click on a running Agent while keeping ordinary file closes available', () => {
  const { container } = render(<TabBar groupId="primary" />)
  const item = container.querySelector<HTMLElement>('[data-tab-id="chat:one"]')!
  fireEvent.pointerDown(item, { button: 1 })
  expect(useTabs.getState().closeIn).not.toHaveBeenCalledWith('chat:one', 'primary')
  const file = container.querySelector<HTMLElement>('[data-tab-id="example"]')!
  fireEvent.pointerDown(file, { button: 1 })
  expect(useTabs.getState().closeIn).toHaveBeenCalledWith('example', 'primary')
})

it('creates an untitled file in the clicked pane even when another pane is active', () => {
  useTabs.setState({
    splitOrientation: 'row',
    groups: [
      { id: 'primary', activeId: 'chat:one', order: ['chat:one', 'chat:pinned'] },
      { id: 'secondary', activeId: 'example', order: ['example'] },
    ],
  })
  render(<TabBar groupId="secondary" />)
  fireEvent.click(screen.getByRole('button', { name: 'tabs.newTextFile' }), { detail: 2 })
  expect(useTabs.getState().openUntitled).toHaveBeenCalledOnce()
  expect(useTabs.getState().openUntitled).toHaveBeenCalledWith({ groupId: 'secondary' })
  expect(contextMenu.current).toBeNull()
})

it('opens the blank tab-bar menu on an empty-area double-click and creates a grouped Untitled', () => {
  const { container } = render(<TabBar groupId="primary" />)
  const strip = container.querySelector<HTMLElement>('[data-tab-strip="true"]')!
  fireEvent.click(strip, { detail: 1, clientX: 40, clientY: 10 })
  expect(contextMenu.current).toBeNull()
  fireEvent.click(strip, { detail: 2, clientX: 40, clientY: 10 })
  expect(contextMenu.current?.items.map((item) => item.label)).toEqual([
    'tabs.newTextFile',
    'tabs.openFile',
  ])
  act(() => contextMenu.current!.items[0].onClick!())
  expect(useTabs.getState().openUntitled).toHaveBeenCalledWith({ groupId: 'primary' })
  act(() => contextMenu.current!.items[1].onClick!())
  expect(openFileDialog).toHaveBeenCalledWith({ groupId: 'primary' })
})

it('opens the same blank menu on an empty-area right-click', () => {
  const { container } = render(<TabBar groupId="primary" />)
  const strip = container.querySelector<HTMLElement>('[data-tab-strip="true"]')!
  fireEvent.contextMenu(strip, { clientX: 50, clientY: 12 })
  expect(contextMenu.current?.items.map((item) => item.label)).toEqual([
    'tabs.newTextFile',
    'tabs.openFile',
  ])
})

it('coalesces tab movement, highlights once per crossing and drops at the release point', () => {
  const frames = stubDragFrames()
  vi.mocked(groupUnderPointer).mockReturnValueOnce('secondary').mockReturnValueOnce('secondary').mockReturnValueOnce('secondary')
  vi.mocked(insertionIndex).mockReturnValueOnce(1)
  useTabs.setState({
    splitOrientation: 'row',
    groups: [
      { id: 'primary', activeId: 'example', order: ['example', 'chat:one'] },
      { id: 'secondary', activeId: 'chat:pinned', order: ['chat:pinned'] },
    ],
  })
  render(<TabBar groupId="primary" />)
  const file = screen.getAllByRole('tab')[0]
  const pointer = (type: string, clientX: number) => fireEvent(type === 'pointerdown' ? file : window,
    new MouseEvent(type, { bubbles: true, clientX, clientY: 10 }))
  pointer('pointerdown', 10)
  pointer('pointermove', 400)
  pointer('pointermove', 450)
  act(frames.paint)
  expect(groupUnderPointer).toHaveBeenCalledOnce()
  expect(groupUnderPointer).toHaveBeenCalledWith(450, 10)
  pointer('pointermove', 480)
  act(frames.paint)
  expect(highlightPane).toHaveBeenCalledOnce()
  expect(highlightPane).toHaveBeenCalledWith('secondary')
  pointer('pointermove', 500)
  pointer('pointerup', 510)
  expect(insertionIndex).toHaveBeenCalledWith('secondary', 510, 10)
  expect(useTabs.getState().moveTabToGroup).toHaveBeenCalledWith('example', 'secondary', 1)
  expect(highlightPane).toHaveBeenLastCalledWith(null)
  expect(frames.size).toBe(0)

  pointer('pointerdown', 10)
  pointer('pointermove', 420)
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(frames.size).toBe(0)
  expect(useTabs.getState().moveTabToGroup).toHaveBeenCalledOnce()
})

it('drags the window from blank tab-strip space without hijacking tabs or blank menus', () => {
  Object.defineProperty(window, '__TAURI_INTERNALS__', { value: {}, configurable: true })
  const { container } = render(<TabBar groupId="primary" />)
  const strip = container.querySelector<HTMLElement>('[data-tab-strip="true"]')!
  const tab = container.querySelector<HTMLElement>('[data-tab-id="example"]')!

  fireEvent.mouseDown(tab, { button: 0, detail: 1 })
  expect(startDragging).not.toHaveBeenCalled()

  fireEvent.mouseDown(strip, { button: 0, detail: 1 })
  expect(startDragging).toHaveBeenCalledOnce()

  startDragging.mockClear()
  fireEvent.mouseDown(strip, { button: 0, detail: 2 })
  fireEvent.mouseDown(strip, { button: 2, detail: 1 })
  expect(startDragging).not.toHaveBeenCalled()

  fireEvent.click(strip, { detail: 2, clientX: 40, clientY: 10 })
  expect(contextMenu.current?.items.map((item) => item.label)).toEqual([
    'tabs.newTextFile',
    'tabs.openFile',
  ])
})

it('renders the blank strip for an empty project pane when requested', () => {
  useTabs.setState({
    tabs: [],
    groups: [{ id: 'primary', activeId: null, order: [] }],
    activeGroupId: 'primary',
  })
  const { container } = render(<TabBar groupId="primary" showEmptyBar />)
  fireEvent.click(screen.getByRole('button', { name: 'tabs.newTextFile' }))
  expect(useTabs.getState().openUntitled).toHaveBeenCalledWith({ groupId: 'primary' })
  const strip = container.querySelector<HTMLElement>('[data-tab-strip="true"]')!
  fireEvent.click(strip, { detail: 2, clientX: 40, clientY: 10 })
  expect(contextMenu.current?.items.map((item) => item.label)).toEqual([
    'tabs.newTextFile',
    'tabs.openFile',
  ])
})

it('keeps tab double-click as promotion without opening the blank menu', () => {
  const { container } = render(<TabBar groupId="primary" />)
  contextMenu.current = null
  const item = container.querySelector<HTMLElement>('[data-tab-id="example"]')!
  fireEvent.doubleClick(item, { clientX: 40, clientY: 10 })
  expect(useTabs.getState().promoteTab).toHaveBeenCalledWith('example')
  expect(contextMenu.current).toBeNull()
})

it('reveals a file near the top every time another tab is selected and selected back', () => {
  useTabs.setState({ tabs: [{ ...tab('a', 'file'), rel: 'src/a.ts' }, { ...tab('b', 'file'), rel: 'src/b.ts' }],
    groups: [{ id: 'primary', activeId: 'a', order: ['a', 'b'] }] })
  vi.mocked(useTabs.getState().activate).mockImplementation((id) => {
    useTabs.setState({ groups: [{ id: 'primary', activeId: id, order: ['a', 'b'] }] })
  })
  const { container } = render(<TabBar groupId="primary" />)
  for (const id of ['b', 'a']) {
    fireEvent(container.querySelector(`[data-tab-id="${id}"]`)!, new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 20, clientY: 10 }))
    fireEvent(window, new MouseEvent('pointerup', { bubbles: true, button: 0 }))
  }
  expect(workspace.requestTreeReveal).toHaveBeenCalledTimes(2)
  expect(workspace.requestTreeReveal).toHaveBeenLastCalledWith({ root: '/repo', rel: 'src/a.ts', isDir: false, upper: true })
  expect(revealInExplorer).not.toHaveBeenCalled()
  vi.mocked(useTabs.getState().activate).mockReset()
})

it('compares changed tabs from the marker and keeps confirmed reload in the menu', async () => {
  useTabs.setState({
    tabs: [{ ...tab('example', 'file'), dirty: true, diskChanged: true }],
    groups: [{ id: 'primary', activeId: 'example', order: ['example'] }],
    activeGroupId: 'primary', splitOrientation: null,
  })
  const { container } = render(<TabBar groupId="primary" />)
  const marker = container.querySelector<HTMLButtonElement>('[aria-label="diskCompare.title"]')!
  expect(marker).toBeTruthy()
  expect(screen.getByLabelText('tabs.unsavedTip')).toBeTruthy()

  fireEvent.click(marker)
  expect(compareDisk).toHaveBeenCalledExactlyOnceWith('example')
  expect(confirm).not.toHaveBeenCalled()

  const item = container.querySelector<HTMLElement>('[data-tab-id="example"]')!
  fireEvent.contextMenu(item)
  expect(contextMenu.current?.items.some((entry) => entry.label === 'diskCompare.title')).toBe(true)
  await act(async () => { contextMenu.current?.items.find(entry => entry.label === 'tabs.reloadFromDisk')?.onClick?.() })
  expect(confirm).toHaveBeenCalled()
  expect(useTabs.getState().reload).toHaveBeenCalledWith('/repo', 'example.ts')

  vi.mocked(recoveryDocument).mockReturnValueOnce('before').mockReturnValueOnce('after')
  await act(async () => { contextMenu.current?.items.find(entry => entry.label === 'tabs.reloadFromDisk')?.onClick?.() })
  expect(useTabs.getState().reload).toHaveBeenCalledOnce()
  expect(toast).toHaveBeenCalledWith('diskCompare.stale', 'warning')
})

it('keeps history buttons in place and disabled during chat without changing pane focus', () => {
  const state = useTabs.getState()
  vi.mocked(state.canNavigate).mockImplementation(direction =>
    useTabs.getState().activeId === 'example' && direction === 'back')
  render(<TabBar groupId="primary" />)
  const back = screen.getByRole<HTMLButtonElement>('button', { name: 'commands.view.back' })
  const forward = screen.getByRole<HTMLButtonElement>('button', { name: 'commands.view.forward' })
  expect(back.disabled).toBe(true)
  expect(forward.disabled).toBe(true)
  fireEvent.click(back)
  fireEvent.click(forward)
  expect(state.navigate).not.toHaveBeenCalled()
  act(() => useTabs.setState({
    activeId: 'example',
    groups: state.groups.map(group => ({ ...group, activeId: 'example' })),
  }))
  expect(back.disabled).toBe(false)
  expect(forward.disabled).toBe(true)
  fireEvent.pointerDown(back)
  expect(state.setActiveGroup).not.toHaveBeenCalled()
  fireEvent.click(back)
  fireEvent.click(forward)
  expect(state.navigate).toHaveBeenCalledExactlyOnceWith('back')
})

it('keeps optional tab actions in one overflow menu while window controls stay outside the collapsible group', () => {
  useTabs.setState({
    tabs: [tab('example', 'file')],
    groups: [{ id: 'primary', activeId: 'example', order: ['example'] }],
    activeGroupId: 'primary', splitOrientation: null,
  })
  const { container } = render(
    <WindowChromeProvider
      slots={{
        leadingOwner: null,
        trailingOwner: 'primary',
        trailing: <span data-testid="window-controls" />,
      }}
    >
      <TabBar groupId="primary" />
    </WindowChromeProvider>,
  )
  const row = container.querySelector('.tide-editor-tabbar')!
  const secondary = row.querySelector('.tide-tabbar-secondary-actions')!
  const overflow = screen.getByRole('button', { name: 'tabs.moreActions' })
  const controls = screen.getByTestId('window-controls')
  expect(row.hasAttribute('data-window-caption-row')).toBe(true)
  expect(secondary.contains(overflow)).toBe(false)
  expect(overflow.compareDocumentPosition(controls) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

  fireEvent.click(overflow)
  expect(contextMenu.current?.items.map((item) => item.label)).toContain('tabs.splitRight')
})

it('navigates only from a tab, leaving its buttons alone', () => {
  const { getAllByRole } = render(<TabBar groupId="primary" />)
  const [first] = getAllByRole('tab')
  fireEvent.keyDown(first, { key: 'ArrowRight' })
  expect(useTabs.getState().activate).toHaveBeenCalledWith('example', 'primary')
  fireEvent.keyDown(screen.getAllByRole('button', { name: 'tabs.closeTip' })[0], { key: 'Enter' })
  expect(useTabs.getState().activate).toHaveBeenCalledOnce()
})
