// @vitest-environment jsdom
import React from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { RootNode, TreeReveal } from '../store/workspace'
import type { MenuItem } from './ContextMenu'
import type { GitStatus } from '../lib/ipc'
import { setMemoryProfile } from '../lib/memoryBudget'
import { FILE_TREE_MOTION_CLOSE_MS } from '../lib/fileTreeMotion'

const { workspace, settings, tabs, chains, git, ui, search, toggleRootCollapsed, openTerminal, newChat, openDirectory, shortcut, drag } = vi.hoisted(() => ({
  workspace: {
    roots: [] as RootNode[], activeRootId: '/repo' as string | null, treeReveal: null as TreeReveal | null,
    toggleDir: vi.fn(), loadMore: vi.fn(), moveEntry: vi.fn(),
    revealPath: vi.fn(), clearTreeReveal: vi.fn(), refreshTree: vi.fn(), collapseAll: vi.fn(), expandAll: vi.fn(),
    setActiveRoot: vi.fn(),
  },
  ui: { setActivityView: vi.fn() },
  search: { searchInFolder: vi.fn() },
  settings: { showHidden: false, compactFolders: false, agentEnabled: true },
  tabs: { tabs: [], activeId: null, openFile: vi.fn() },
  chains: { chains: {}, revision: 0, resolve: vi.fn(), invalidate: vi.fn() },
  git: { statuses: {} as Record<string, GitStatus>, revisions: {} },
  toggleRootCollapsed: vi.fn(),
  openTerminal: vi.fn(), newChat: vi.fn(), openDirectory: vi.fn(),
  shortcut: { agentAsk: '', treeDelete: '' },
  drag: { begin: vi.fn(), justFinished: false },
}))
vi.mock('../store/workspace', () => ({
  useWorkspace: Object.assign((select: (state: unknown) => unknown) => select({ ...workspace, toggleRootCollapsed }),
    { getState: () => ({ ...workspace, toggleRootCollapsed }) }),
}))
vi.mock('../store/settings', () => ({ useSettings: (select: (state: unknown) => unknown) => select(settings) }))
vi.mock('../store/tabs', () => ({ useTabs: (select: (state: unknown) => unknown) => select(tabs) }))
vi.mock('../store/git', () => ({ useGit: (select: (state: unknown) => unknown) => select(git) }))
vi.mock('../store/folderChain', () => ({
  useFolderChain: Object.assign(
    (select: (state: unknown) => unknown) => select(chains),
    { getState: () => chains },
  ),
}))
vi.mock('../store/ui', () => ({ useUi: { getState: () => ui } }))
vi.mock('../store/agent', () => ({ useAgent: { getState: () => ({ newChat }) } }))
vi.mock('../store/search', () => ({ useSearch: { getState: () => search } }))
vi.mock('../store/terminal', () => ({ useTerminal: { getState: () => ({ open: openTerminal }) } }))
vi.mock('../lib/useShortcut', () => ({ useShortcut: (id: string) => id === 'tree.delete' ? shortcut.treeDelete : id === 'agent.ask' ? shortcut.agentAsk : '' }))
vi.mock('../lib/actions', () => ({ deleteEntryFlow: vi.fn(), newEntry: vi.fn(), revealEntry: vi.fn(), openFolderDialog: vi.fn(), openProjectDirectory: openDirectory, openProjectTerminal: vi.fn(), revealInExplorer: vi.fn() }))
vi.mock('../lib/clipboard', () => ({ copyText: vi.fn() }))
vi.mock('../lib/fileDragState', () => ({ beginFilePointerDrag: drag.begin, wasFileDragJustFinished: () => drag.justFinished }))
vi.mock('../i18n', () => ({ useT: () => (key: string) => key, useLocale: () => 'en', t: (key: string) => key }))
vi.mock('./FileIcon', () => ({ FileIcon: () => null }))
vi.mock('./Icon', () => ({ Icon: () => null }))
vi.mock('./ContextMenu', () => ({ ContextMenu: ({ items }: { items: MenuItem[] }) => <div data-testid="tree-menu">
  {items.map((item, index) => item.type === 'separator' ? <hr key={index} />
    : <button key={index} data-shortcut={item.shortcut} onClick={item.onClick}>{item.label}</button>)}
</div> }))
import { FileTree, ExplorerHeader, ProjectBadge, ROW_H, centeredTreeLeft, centeredTreeTop } from './FileTree'
import { runtimeCommandAvailable } from '../lib/commandRuntime'
import { deleteEntryFlow } from '../lib/actions'

beforeEach(() => {
  vi.clearAllMocks()
  setMemoryProfile('normal')
  settings.agentEnabled = true
  shortcut.agentAsk = ''
  shortcut.treeDelete = ''
  settings.showHidden = false
  settings.compactFolders = false
  chains.chains = {}
  git.statuses = {}
  workspace.activeRootId = '/repo'
  workspace.treeReveal = null
  workspace.revealPath.mockReset()
  workspace.clearTreeReveal.mockReset()
  drag.justFinished = false
  workspace.roots = [{ id: '/repo', name: 'Repo', isGitRepo: false, collapsed: false, expanded: {},
    tree: { '': { entries: [], total: 0, hasMore: false, loading: false } } }]
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1))
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
})
afterEach(() => { cleanup(); setMemoryProfile('normal'); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

function sizeTree(
  tree: HTMLElement,
  size: { clientWidth: number; clientHeight: number; scrollWidth: number; scrollHeight: number },
) {
  for (const [key, value] of Object.entries(size)) {
    Object.defineProperty(tree, key, { configurable: true, value })
  }
}

function runAnimationFramesImmediately() {
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callback(0)
    return 1
  })
}

it.each([false, true])('leaves a loaded tree blank without a placeholder (hidden entries=%s)', hidden => {
  if (hidden) workspace.roots[0].tree[''].entries = [{
    name: '.hidden', path: '.hidden', isDir: false, isSymlink: false, ignored: false, size: 0, mtime: 0,
  }]
  const { container } = render(<FileTree />)
  const tree = container.querySelector('.tree-pane')!
  expect(tree.textContent).toBe('')
  // Only the virtual row spacer remains; an empty-state container must not occupy space.
  expect(tree.childElementCount).toBe(1)
  expect(screen.queryByText('explorer.reading')).toBeNull()
  expect(screen.queryByRole('button', { name: 'explorer.collapsed' })).toBeNull()
})

it('shows the reading hint until the root has loaded, then removes its container', () => {
  workspace.roots[0].tree = {}
  const { container, rerender } = render(<FileTree />)
  expect(screen.getByText('explorer.reading')).toBeTruthy()
  workspace.roots[0] = { ...workspace.roots[0], tree: {
    '': { entries: [], total: 0, hasMore: false, loading: false },
  } }
  workspace.roots = [...workspace.roots]
  rerender(<FileTree />)
  expect(screen.queryByText('explorer.reading')).toBeNull()
  expect(container.querySelector('.tree-pane')!.childElementCount).toBe(1)
})

it('renders primed folder chains with the first committed rows', () => {
  settings.compactFolders = true
  chains.chains = { '/repo:src': 'src/main/java' }
  workspace.roots[0].tree[''] = {
    entries: [{ name: 'src', path: 'src', isDir: true, isSymlink: false, ignored: false, size: 0, mtime: 0 }],
    total: 1,
    hasMore: false,
    loading: false,
  }
  render(<FileTree />)
  expect(screen.getByText('src/main/java')).toBeTruthy()
})

it('keeps the collapsed hint actionable even when the roots have not been read', () => {
  workspace.roots = ['/repo', '/other'].map(id => ({
    id, name: id, isGitRepo: false, collapsed: true, expanded: {}, tree: {},
  }))
  render(<FileTree />)
  expect(screen.queryByText('explorer.reading')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'explorer.collapsed' }))
  expect(toggleRootCollapsed.mock.calls).toEqual([['/repo'], ['/other']])
})


it('centers a row in the tree viewport and clamps at both ends', () => {
  expect(centeredTreeTop(0, 10 * ROW_H, 100)).toBe(0)
  expect(centeredTreeTop(50, 10 * ROW_H, 100)).toBe(50 * ROW_H - (10 * ROW_H - ROW_H) / 2)
  expect(centeredTreeTop(99, 10 * ROW_H, 100)).toBe(100 * ROW_H - 10 * ROW_H)
  expect(centeredTreeTop(3, 20 * ROW_H, 5)).toBe(0)
})

it('centers a deep row label horizontally and clamps to the scroll range', () => {
  expect(centeredTreeLeft(0, 40, 200, 400)).toBe(0)
  expect(centeredTreeLeft(100, 40, 200, 400)).toBe(20)
  expect(centeredTreeLeft(350, 40, 200, 400)).toBe(200)
})

it('uses an inactive overlay scrollbar instead of the resident sidebar scrollbar', () => {
  const { container } = render(<FileTree />)
  const tree = container.querySelector<HTMLElement>('.tree-pane')!
  const overlay = container.querySelector<HTMLElement>('.tree-scrollbars')!
  expect(tree.classList.contains('sidebar-scroll')).toBe(false)
  expect(overlay.dataset.active).toBe('false')
  expect(overlay.dataset.axisY).toBe('false')
  expect(overlay.dataset.axisX).toBe('false')
  expect(overlay.getAttribute('aria-hidden')).toBe('true')
  expect(overlay.querySelector('.tree-scrollbar-y')).toBeTruthy()
  expect(overlay.querySelector('.tree-scrollbar-x')).toBeTruthy()
})

it('fills the selected row across the pane\'s whole scrollable width', () => {
  workspace.roots[0].tree[''] = {
    entries: [{ name: 'src', path: 'src', isDir: true, isSymlink: false, ignored: false, size: 0, mtime: 0 }],
    total: 1, hasMore: false, loading: false,
  }
  // A fresh render sees the mocked geometry: a row must span the scrollable width (420), not a
  // percentage that the engine resolves against the narrower inner list box.
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(300)
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(420)
  const { container } = render(<FileTree />)
  const pane = container.querySelector<HTMLElement>('.tree-pane')!
  expect(pane.style.getPropertyValue('--tree-row-fill')).toBe('420px')
  const row = container.querySelector<HTMLElement>('.tree-row')!
  expect(row.style.minWidth).toBe('var(--tree-row-fill, 100%)')
})

it('pins directory change dots to the visible edge while row fill spans the scroll width', () => {
  workspace.roots[0].tree[''] = {
    entries: [{ name: 'src', path: 'src', isDir: true, isSymlink: false, ignored: false, size: 0, mtime: 0 }],
    total: 1, hasMore: false, loading: false,
  }
  git.statuses = {
    '/repo': {
      isRepo: true, branch: 'main', head: 'abc', ahead: 0, behind: 0,
      staged: [], changes: [{ path: 'src/App.tsx', status: 'M' }], untracked: [], conflicts: [],
      operation: null, pendingMessage: '', error: null,
    },
  }
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(220)
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(520)
  const { container } = render(<FileTree />)
  const pane = container.querySelector<HTMLElement>('.tree-pane')!
  const row = container.querySelector<HTMLElement>('.tree-row')!
  const mark = row.querySelector<HTMLElement>('[data-tree-mark]')!
  expect(pane.style.getPropertyValue('--tree-row-fill')).toBe('520px')
  expect(row.style.minWidth).toBe('var(--tree-row-fill, 100%)')
  expect(mark.style.position).toBe('sticky')
  expect(mark.style.right).toBe('8px')
  expect(mark.querySelector('.bg-warning')).toBeTruthy()
})

it('reveals both scrollbar axes during a user scroll and fades them after 700ms', () => {
  vi.useFakeTimers()
  runAnimationFramesImmediately()
  const { container } = render(<FileTree />)
  const tree = container.querySelector<HTMLElement>('.tree-pane')!
  const overlay = container.querySelector<HTMLElement>('.tree-scrollbars')!
  const thumbY = overlay.querySelector<HTMLElement>('.tree-scrollbar-y')!
  const thumbX = overlay.querySelector<HTMLElement>('.tree-scrollbar-x')!
  sizeTree(tree, { clientWidth: 300, clientHeight: 240, scrollWidth: 900, scrollHeight: 2400 })
  tree.scrollTop = 600
  tree.scrollLeft = 150

  fireEvent.wheel(tree)
  fireEvent.scroll(tree)

  expect(overlay.dataset.active).toBe('true')
  expect(overlay.dataset.axisY).toBe('true')
  expect(overlay.dataset.axisX).toBe('true')
  expect(parseFloat(thumbY.style.height)).toBeGreaterThanOrEqual(24)
  expect(parseFloat(thumbY.style.top)).toBeGreaterThan(3)
  expect(parseFloat(thumbX.style.width)).toBeGreaterThanOrEqual(24)
  expect(parseFloat(thumbX.style.left)).toBeGreaterThan(3)

  act(() => vi.advanceTimersByTime(699))
  expect(overlay.dataset.active).toBe('true')
  act(() => vi.advanceTimersByTime(1))
  expect(overlay.dataset.active).toBe('false')
})

it.each([
  ['vertical', { clientWidth: 400, clientHeight: 240, scrollWidth: 400, scrollHeight: 2400 }, 'true', 'false'],
  ['horizontal', { clientWidth: 300, clientHeight: 240, scrollWidth: 900, scrollHeight: 240 }, 'false', 'true'],
] as const)('shows only the %s thumb when that axis overflows', (_axis, size, y, x) => {
  runAnimationFramesImmediately()
  const { container } = render(<FileTree />)
  const tree = container.querySelector<HTMLElement>('.tree-pane')!
  const overlay = container.querySelector<HTMLElement>('.tree-scrollbars')!
  sizeTree(tree, { ...size })
  if (y === 'true') tree.scrollTop = 600
  if (x === 'true') tree.scrollLeft = 150

  fireEvent.wheel(tree)
  fireEvent.scroll(tree)

  expect(overlay.dataset.active).toBe('true')
  expect(overlay.dataset.axisY).toBe(y)
  expect(overlay.dataset.axisX).toBe(x)
})

it('does not reveal the overlay for programmatic scrolls or restored offsets', () => {
  runAnimationFramesImmediately()
  const { container } = render(<FileTree />)
  const tree = container.querySelector<HTMLElement>('.tree-pane')!
  const overlay = container.querySelector<HTMLElement>('.tree-scrollbars')!
  sizeTree(tree, { clientWidth: 300, clientHeight: 240, scrollWidth: 900, scrollHeight: 2400 })
  tree.scrollTop = 600
  tree.scrollLeft = 150

  fireEvent.scroll(tree)

  expect(overlay.dataset.active).toBe('false')
})

it('expires wheel intent when the pane cannot scroll', () => {
  vi.useFakeTimers()
  runAnimationFramesImmediately()
  const { container } = render(<FileTree />)
  const tree = container.querySelector<HTMLElement>('.tree-pane')!
  const overlay = container.querySelector<HTMLElement>('.tree-scrollbars')!
  sizeTree(tree, { clientWidth: 300, clientHeight: 240, scrollWidth: 900, scrollHeight: 2400 })

  fireEvent.wheel(tree)
  act(() => vi.advanceTimersByTime(700))
  tree.scrollTop = 600
  tree.scrollLeft = 150
  fireEvent.scroll(tree)

  expect(overlay.dataset.active).toBe('false')
})

it('keeps the 120ms scroll-idle gate before resolving visible folder chains', () => {
  vi.useFakeTimers()
  settings.compactFolders = true
  workspace.roots[0].tree[''] = {
    entries: [{ name: 'dir', path: 'dir', isDir: true, isSymlink: false, ignored: false, size: 0, mtime: 0 }],
    total: 1, hasMore: false, loading: false,
  }
  const { container } = render(<FileTree />)
  expect(chains.resolve).toHaveBeenCalledWith('/repo', 'dir', false)
  chains.resolve.mockClear()

  const tree = container.querySelector<HTMLElement>('.tree-pane')!
  fireEvent.scroll(tree)
  act(() => vi.advanceTimersByTime(119))
  expect(chains.resolve).not.toHaveBeenCalled()
  act(() => vi.advanceTimersByTime(1))
  expect(chains.resolve).toHaveBeenCalledWith('/repo', 'dir', false)
})

it('reveals a paged file row and centers it vertically', async () => {
  const entries = Array.from({ length: 300 }, (_, i) => ({
    name: `f${i}.ts`, path: `f${i}.ts`, isDir: false, isSymlink: false, ignored: false, size: 1, mtime: 1,
  }))
  workspace.roots = [{
    id: '/repo', name: 'Repo', isGitRepo: false, collapsed: false, expanded: {},
    tree: { '': { entries, total: entries.length, hasMore: false, loading: false } },
  }]
  workspace.treeReveal = { root: '/repo', rel: 'f299.ts', isDir: false, nonce: 1, center: true }
  workspace.revealPath.mockResolvedValue({ found: true, fallbackRel: 'f299.ts' })

  const { container } = render(<FileTree />)
  await act(async () => {})

  expect(workspace.revealPath).toHaveBeenCalledWith('/repo', 'f299.ts', false)
  const tree = container.querySelector<HTMLElement>('.tree-pane')!
  await waitFor(() => expect(tree.scrollTop).toBe(299 * ROW_H + ROW_H / 2))
  expect(workspace.clearTreeReveal).toHaveBeenCalledWith(1)
})

it('uses paged reveal for an upper-position file tab and preserves horizontal scroll', async () => {
  const entries = Array.from({ length: 300 }, (_, i) => ({
    name: `f${i}.ts`, path: `f${i}.ts`, isDir: false, isSymlink: false, ignored: false, size: 1, mtime: 1,
  }))
  workspace.roots[0].tree[''] = { entries, total: entries.length, hasMore: false, loading: false }
  workspace.treeReveal = { root: '/repo', rel: 'f150.ts', isDir: false, nonce: 2, upper: true }
  workspace.revealPath.mockResolvedValue({ found: true, fallbackRel: 'f150.ts' })
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(240)
  const { container } = render(<FileTree />)
  const tree = container.querySelector<HTMLElement>('.tree-pane')!
  tree.scrollLeft = 87
  await act(async () => {})
  expect(workspace.revealPath).toHaveBeenCalledWith('/repo', 'f150.ts', false)
  await waitFor(() => expect(tree.scrollTop).toBe(150 * ROW_H - 240 / 4))
  expect(tree.scrollLeft).toBe(87)
  expect(workspace.clearTreeReveal).toHaveBeenCalledWith(2)
})

it.each([true, false])('places the folder terminal entry immediately after Agent, or first when Agent is disabled (%s)', enabled => {
  settings.agentEnabled = enabled
  shortcut.agentAsk = enabled ? '⇧⌘A' : ''
  shortcut.treeDelete = '⌘Delete'
  workspace.roots[0].tree[''].entries = [{ name: 'docs', path: 'docs', isDir: true, isSymlink: false, ignored: false, size: 0, mtime: 0 }]
  render(<FileTree />)
  fireEvent.contextMenu(screen.getByText('docs'))
  const menu = within(screen.getByTestId('tree-menu'))
  const labels = menu.getAllByRole('button').map(button => button.textContent)
  expect(labels.slice(0, enabled ? 2 : 1)).toEqual(enabled
    ? ['commands.agent.ask', 'explorer.openTerminalHere'] : ['explorer.openTerminalHere'])
  if (enabled) expect(menu.getByRole('button', { name: 'commands.agent.ask' }).getAttribute('data-shortcut')).toBe('⇧⌘A')
  expect(menu.getByRole('button', { name: 'explorer.revealInFolder' })).toBeTruthy()
  const remove = menu.getByRole('button', { name: 'common.delete' })
  expect(remove.getAttribute('data-shortcut')).toBe('⌘Delete')
  expect(menu.getAllByRole('button').filter(button => button.textContent === 'common.delete')).toHaveLength(1)
  fireEvent.click(remove)
  expect(deleteEntryFlow).toHaveBeenCalledExactlyOnceWith('/repo', 'docs')
  fireEvent.click(menu.getByRole('button', { name: 'explorer.openTerminalHere' }))
  expect(openTerminal).toHaveBeenCalledExactlyOnceWith('/repo', 'docs')
  expect(newChat).not.toHaveBeenCalled()
})

it('searches a folder by activating its project and filling the include box', () => {
  workspace.roots[0].tree[''].entries = [{ name: 'docs', path: 'docs', isDir: true, isSymlink: false, ignored: false, size: 0, mtime: 0 }]
  render(<FileTree />)
  fireEvent.contextMenu(screen.getByText('docs'))
  fireEvent.click(within(screen.getByTestId('tree-menu')).getByRole('button', { name: 'explorer.searchInFolder' }))
  expect(workspace.setActiveRoot).toHaveBeenCalledWith('/repo')
  expect(search.searchInFolder).toHaveBeenCalledWith('docs')
  expect(ui.setActivityView).toHaveBeenCalledWith('search')
})

it('stacks a folder into the current search list from the menu entry below Search in folder', () => {
  workspace.roots[0].tree[''].entries = [
    { name: 'docs', path: 'docs', isDir: true, isSymlink: false, ignored: false, size: 0, mtime: 0 },
    { name: 'readme.md', path: 'readme.md', isDir: false, isSymlink: false, ignored: false, size: 1, mtime: 0 },
  ]
  render(<FileTree />)
  // Only folders offer the two search actions
  fireEvent.contextMenu(screen.getByText('readme.md'))
  expect(within(screen.getByTestId('tree-menu')).queryByRole('button', { name: 'explorer.addToFolderSearch' })).toBeNull()
  fireEvent.contextMenu(screen.getByText('docs'))
  const menu = within(screen.getByTestId('tree-menu'))
  const labels = menu.getAllByRole('button').map(button => button.textContent)
  expect(labels.indexOf('explorer.addToFolderSearch')).toBe(labels.indexOf('explorer.searchInFolder') + 1)
  fireEvent.click(menu.getByRole('button', { name: 'explorer.addToFolderSearch' }))
  expect(workspace.setActiveRoot).toHaveBeenCalledWith('/repo')
  expect(search.searchInFolder).toHaveBeenCalledWith('docs', 'add')
  expect(ui.setActivityView).toHaveBeenCalledWith('search')
})

it('starts a fresh folder list when stacking from another project', () => {
  workspace.activeRootId = '/other'
  workspace.roots[0].tree[''].entries = [{ name: 'docs', path: 'docs', isDir: true, isSymlink: false, ignored: false, size: 0, mtime: 0 }]
  render(<FileTree />)
  fireEvent.contextMenu(screen.getByText('docs'))
  fireEvent.click(within(screen.getByTestId('tree-menu')).getByRole('button', { name: 'explorer.addToFolderSearch' }))
  expect(workspace.setActiveRoot).toHaveBeenCalledWith('/repo')
  expect(search.searchInFolder).toHaveBeenCalledWith('docs')
  expect(search.searchInFolder).not.toHaveBeenCalledWith('docs', 'add')
})

it('opens the root folder on label double-click and exposes the penultimate folder action', () => {
  const { container } = render(<ExplorerHeader />)
  fireEvent.doubleClick(screen.getByRole('button', { name: 'explorer.toggleProjectAria' }))
  expect(openDirectory).toHaveBeenCalledWith('/repo')
  const buttons = container.querySelectorAll('button[data-tip]')
  expect(buttons[buttons.length - 2].getAttribute('data-tip')).toBe('project.openDirectory')
  fireEvent.click(buttons[buttons.length - 2])
  expect(openDirectory).toHaveBeenCalledTimes(2)
  fireEvent.contextMenu(screen.getByRole('button', { name: 'explorer.toggleProjectAria' }))
  expect(screen.getByRole('button', { name: 'project.openNativeTerminal' })).toBeTruthy()
})

it('keeps the project badge out of the sidebar header and renders it for the rail slot', () => {
  const header = render(<ExplorerHeader />)
  expect(header.queryByRole('button', { name: 'titlebar.projectAria' })).toBeNull()
  header.unmount()

  render(<ProjectBadge />)
  expect(screen.getByRole('button', { name: 'titlebar.projectAria' }).textContent).toBe('RE')
})

it('hides explorer header actions outside the explorer while keeping the project label', () => {
  const { container, rerender } = render(<ExplorerHeader showExplorerActions={false} />)
  expect(screen.getByRole('button', { name: 'explorer.toggleProjectAria' })).toBeTruthy()
  for (const tip of ['explorer.newFileTip', 'explorer.newFolderTip', 'project.openDirectory', 'explorer.moreActions']) {
    expect(screen.queryByRole('button', { name: tip })).toBeNull()
  }
  rerender(<ExplorerHeader showExplorerActions />)
  expect(container.querySelectorAll('button[data-tip]')).toHaveLength(5)
})

it('keeps refresh and expand/collapse in the explorer More menu', async () => {
  const { container } = render(<ExplorerHeader />)
  const buttons = [...container.querySelectorAll('button[data-tip]')]
  expect(buttons.slice(1).map(button => button.getAttribute('data-tip'))).toEqual([
    'explorer.newFileTip', 'explorer.newFolderTip', 'project.openDirectory', 'explorer.moreActions',
  ])
  fireEvent.click(screen.getByRole('button', { name: 'explorer.moreActions' }))
  const menu = within(screen.getByTestId('tree-menu'))
  expect(menu.getByRole('button', { name: 'explorer.refreshTip' })).toBeTruthy()
  fireEvent.click(menu.getByRole('button', { name: 'explorer.refreshTip' }))
  expect(workspace.refreshTree).toHaveBeenCalledOnce()
  fireEvent.click(screen.getByRole('button', { name: 'explorer.moreActions' }))
  await act(async () => {
    fireEvent.click(within(screen.getByTestId('tree-menu')).getByRole('button', { name: 'explorer.expandAll' }))
  })
  expect(workspace.expandAll).toHaveBeenCalledWith('/repo', false)
})

it('extends a folder expansion downward instead of pinning the new bottom', async () => {
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(240)
  // The virtual window follows the rounded scroll offset on the next frame; run it immediately.
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callback(0)
    return 1
  })
  const file = (name: string) => ({
    name, path: name, isDir: false, isSymlink: false, ignored: false, size: 1, mtime: 1,
  })
  const entries = Array.from({ length: 100 }, (_, i) => file(`f${i}.ts`))
  entries.push({
    name: 'dir', path: 'dir', isDir: true, isSymlink: false, ignored: false, size: 0, mtime: 0,
  })
  workspace.roots = [{
    id: '/repo', name: 'Repo', isGitRepo: false, collapsed: false, expanded: {},
    tree: { '': { entries, total: entries.length, hasMore: false, loading: false } },
  }]

  const { container, rerender } = render(<FileTree />)
  await act(async () => {})
  const tree = container.querySelector<HTMLElement>('.tree-pane')!
  const oldMax = entries.length * ROW_H - 240
  tree.scrollTop = oldMax
  fireEvent.scroll(tree)

  fireEvent.click(screen.getByText('dir'))
  expect(workspace.toggleDir).toHaveBeenCalledWith('/repo', 'dir')

  const root = workspace.roots[0]
  workspace.roots = [{
    ...root,
    expanded: { dir: true },
    tree: {
      ...root.tree,
      dir: { entries: [file('dir/child.ts')], total: 1, hasMore: false, loading: false },
    },
  }]
  rerender(<FileTree />)
  await act(async () => {})

  // The rows above dir stay put; the child is allowed to appear below the old viewport.
  expect(tree.scrollTop).toBe(oldMax)
  expect(tree.scrollTop).toBeLessThan((entries.length + 1) * ROW_H - 240)
})

it('pages the tree with ⌘/Ctrl arrows without moving the selection', () => {
  const file = (name: string) => ({
    name, path: name, isDir: false, isSymlink: false, ignored: false, size: 1, mtime: 1,
  })
  workspace.roots = [{
    id: '/repo', name: 'Repo', isGitRepo: false, collapsed: false, expanded: {},
    tree: { '': { entries: [file('a.ts'), file('b.ts')], total: 2, hasMore: false, loading: false } },
  }]
  const { container } = render(<FileTree />)
  const tree = container.querySelector<HTMLElement>('.tree-pane')!
  // jsdom has no layout: give the pane a viewport and scrollable content
  Object.defineProperty(tree, 'clientHeight', { configurable: true, value: 240 })
  Object.defineProperty(tree, 'scrollHeight', { configurable: true, value: 2400 })
  Object.defineProperty(tree, 'clientWidth', { configurable: true, value: 300 })
  Object.defineProperty(tree, 'scrollWidth', { configurable: true, value: 900 })
  const selectedLabel = () =>
    container.querySelector<HTMLElement>('.tree-row[data-selected="true"] [data-tree-label]')?.textContent

  fireEvent.click(screen.getByText('a.ts'))
  expect(selectedLabel()).toBe('a.ts')

  fireEvent.keyDown(tree, { key: 'ArrowDown', metaKey: true })
  expect(tree.scrollTop).toBe(Math.round(240 * 0.9))
  fireEvent.keyDown(tree, { key: 'ArrowRight', ctrlKey: true })
  expect(tree.scrollLeft).toBe(Math.round(300 * 0.35))
  // The reading viewport moves; the selection stays where the user left it.
  expect(selectedLabel()).toBe('a.ts')
})

it('leaves arrow keys inside the rename input to the input itself', () => {
  workspace.roots[0].tree[''] = {
    entries: [{ name: 'docs', path: 'docs', isDir: true, isSymlink: false, ignored: false, size: 0, mtime: 0 }],
    total: 1, hasMore: false, loading: false,
  }
  const { container } = render(<FileTree />)
  const tree = container.querySelector<HTMLElement>('.tree-pane')!
  Object.defineProperty(tree, 'clientHeight', { configurable: true, value: 240 })
  Object.defineProperty(tree, 'scrollHeight', { configurable: true, value: 2400 })

  fireEvent.click(screen.getByText('docs'))
  fireEvent.keyDown(tree, { key: 'Enter' })
  const input = screen.getByRole('textbox')
  input.focus()
  fireEvent.keyDown(input, { key: 'ArrowDown', metaKey: true })
  expect(tree.scrollTop).toBe(0)
})

it('registers tree.open for the tree and leaves the chat jump to the agent', () => {
  const file = (name: string) => ({
    name, path: name, isDir: false, isSymlink: false, ignored: false, size: 1, mtime: 1,
  })
  workspace.roots = [{
    id: '/repo', name: 'Repo', isGitRepo: false, collapsed: false, expanded: {},
    tree: { '': { entries: [file('a.ts')], total: 1, hasMore: false, loading: false } },
  }]
  const { container } = render(<FileTree />)
  const tree = container.querySelector<HTMLElement>('.tree-pane')!
  fireEvent.click(screen.getByText('a.ts'))
  tree.focus()
  expect(runtimeCommandAvailable('tree.open')).toBe(true)
  expect(runtimeCommandAvailable('context.openOrLatest')).toBe(false)
})


function media(reduced: boolean) {
  vi.stubGlobal('matchMedia', vi.fn(() => ({
    matches: reduced,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
  })))
}

function installAnimationApi() {
  const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate')
  const cancel = vi.fn()
  const animate = vi.fn((_keyframes: Keyframe[], _options?: KeyframeAnimationOptions) => ({
    finished: new Promise<void>(() => {}),
    cancel,
  }))
  Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate })
  return {
    animate,
    cancel,
    restore: () => {
      if (original) Object.defineProperty(HTMLElement.prototype, 'animate', original)
      else Reflect.deleteProperty(HTMLElement.prototype, 'animate')
    },
  }
}

function directory(open = false): RootNode {
  return {
    id: '/repo', name: 'Repo', isGitRepo: false, collapsed: false,
    expanded: open ? { docs: true } : {},
    tree: {
      '': { entries: [{ name: 'docs', path: 'docs', isDir: true, isSymlink: false, ignored: false, size: 0, mtime: 0 }], total: 1, hasMore: false, loading: false },
      ...(open ? { docs: { entries: [{ name: 'child.ts', path: 'docs/child.ts', isDir: false, isSymlink: false, ignored: false, size: 1, mtime: 1 }], total: 1, hasMore: false, loading: false } } : {}),
    },
  }
}

it('animates a user folder expansion and cancels motion when the tree scrolls', async () => {
  media(false)
  const api = installAnimationApi()
  try {
    let finish!: () => void
    workspace.toggleDir.mockReturnValueOnce(new Promise<void>((done) => { finish = done }))
    workspace.roots = [directory(false)]
    const view = render(<FileTree />)
    fireEvent.click(screen.getByText('docs'))
    workspace.roots = [directory(true)]
    view.rerender(<FileTree />)
    await act(async () => {
      finish()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(api.animate).toHaveBeenCalled()
    fireEvent.scroll(view.container.querySelector('.tree-pane')!)
    expect(api.cancel).toHaveBeenCalled()
  } finally {
    api.restore()
  }
})

it('toggles immediately without motion in lightweight mode or with reduced motion', () => {
  media(false)
  const api = installAnimationApi()
  try {
    setMemoryProfile('light')
    workspace.roots = [directory(false)]
    const view = render(<FileTree />)
    fireEvent.click(screen.getByText('docs'))
    expect(workspace.toggleDir).toHaveBeenCalledWith('/repo', 'docs')
    expect(api.animate).not.toHaveBeenCalled()
    view.unmount()

    setMemoryProfile('normal')
    media(true)
    workspace.roots = [directory(false)]
    render(<FileTree />)
    fireEvent.click(screen.getByText('docs'))
    expect(api.animate).not.toHaveBeenCalled()
  } finally {
    api.restore()
  }
})

it('toggles a folder on a rapid second click but keeps file double-click suppression', () => {
  media(false)
  workspace.roots = [directory(false)]
  const view = render(<FileTree />)
  fireEvent.click(screen.getByText('docs'), { detail: 1 })
  expect(workspace.toggleDir).toHaveBeenCalledTimes(1)

  workspace.roots = [directory(true)]
  view.rerender(<FileTree />)
  fireEvent.click(screen.getByText('docs'), { detail: 2 })
  expect(workspace.toggleDir).toHaveBeenCalledTimes(2)
  expect(workspace.toggleDir).toHaveBeenLastCalledWith('/repo', 'docs')

  workspace.roots = [{
    id: '/repo', name: 'Repo', isGitRepo: false, collapsed: false, expanded: {},
    tree: {
      '': {
        entries: [{ name: 'a.ts', path: 'a.ts', isDir: false, isSymlink: false, ignored: false, size: 1, mtime: 1 }],
        total: 1, hasMore: false, loading: false,
      },
    },
  }]
  view.rerender(<FileTree />)
  const file = screen.getByText('a.ts')
  fireEvent.click(file, { detail: 1 })
  fireEvent.click(file, { detail: 2 })
  expect(tabs.openFile).toHaveBeenCalledTimes(1)
})

it('keeps active motion until an accepted row click, captures the pressed row and reverses direction', async () => {
  media(false)
  const api = installAnimationApi()
  try {
    let finish!: () => void
    workspace.toggleDir.mockReturnValueOnce(new Promise<void>((done) => { finish = done }))
    workspace.roots = [directory(false)]
    const view = render(<FileTree />)
    fireEvent.click(screen.getByText('docs'), { detail: 1 })
    workspace.roots = [directory(true)]
    view.rerender(<FileTree />)
    await act(async () => {
      finish()
      await Promise.resolve()
      await Promise.resolve()
    })
    const openAnimations = api.animate.mock.calls.length
    expect(openAnimations).toBeGreaterThan(0)
    expect(api.cancel).not.toHaveBeenCalled()

    workspace.toggleDir.mockImplementationOnce(() => {
      workspace.roots = [directory(false)]
      return Promise.resolve()
    })
    const row = screen.getByText('docs').closest<HTMLElement>('.tree-row')!
    const setPointerCapture = vi.fn()
    const releasePointerCapture = vi.fn()
    row.setPointerCapture = setPointerCapture
    row.hasPointerCapture = vi.fn(() => true)
    row.releasePointerCapture = releasePointerCapture

    fireEvent.pointerDown(row, { button: 0, pointerId: 7 })
    expect(setPointerCapture).toHaveBeenCalledWith(7)
    expect(api.cancel).not.toHaveBeenCalled()
    expect(workspace.toggleDir).toHaveBeenCalledTimes(1)

    fireEvent.pointerUp(row, { pointerId: 7 })
    expect(releasePointerCapture).toHaveBeenCalledWith(7)
    expect(workspace.toggleDir).toHaveBeenCalledTimes(1)

    fireEvent.click(row, { detail: 2 })
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(workspace.toggleDir).toHaveBeenCalledTimes(2)
    expect(api.cancel).toHaveBeenCalled()
    expect(api.animate.mock.calls.length).toBeGreaterThan(openAnimations)
    expect(api.animate.mock.calls.some(([, options]) => options?.duration === FILE_TREE_MOTION_CLOSE_MS)).toBe(true)

    fireEvent.pointerDown(row, { button: 0, pointerId: 8 })
    fireEvent.pointerCancel(row, { pointerId: 8 })
    expect(releasePointerCapture).toHaveBeenLastCalledWith(8)
  } finally {
    api.restore()
  }
})

it('does not toggle a folder when the click follows a completed drag', () => {
  drag.justFinished = true
  workspace.roots = [directory(true)]
  render(<FileTree />)
  fireEvent.click(screen.getByText('docs'), { detail: 1 })
  expect(workspace.toggleDir).not.toHaveBeenCalled()
})
