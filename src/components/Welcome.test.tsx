// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const { workspace, ui } = vi.hoisted(() => ({ workspace: {
  roots: [] as { id: string; name: string; isGitRepo: boolean }[],
  recent: [] as { path: string; name: string }[],
  favoriteFiles: [] as { path: string; name: string; addedAt: number }[],
  activeRootId: null as string | null,
  setActiveRoot: vi.fn(), removeRecent: vi.fn(), removeFavoriteFile: vi.fn(),
}, ui: { setOverlay: vi.fn(), openQuickOpen: vi.fn() } }))

vi.mock('../lib/useShortcut', () => ({
  useShortcut: (id: string) => id === 'file.open' ? '' : id === 'view.quickOpen' ? '⌘P / ⌃G / ⌘G' : '⇧⌘P',
  useShortcutTip: (id: string, label: string) => `${label} (${id})`,
}))
vi.mock('../lib/actions', () => ({
  addFavoriteFilesDialog: vi.fn(),
  newWindow: vi.fn(),
  openFileDialog: vi.fn(),
  openFolderDialog: vi.fn(),
  openWorkspace: vi.fn(),
}))
vi.mock('../store/workspace', () => ({
  useWorkspace: Object.assign((selector: (state: typeof workspace) => unknown) => selector(workspace),
    { getState: () => workspace, subscribe: vi.fn(() => () => {}) }),
}))
vi.mock('../store/ui', () => ({
  useUi: (selector: (state: typeof ui) => unknown) => selector(ui),
}))
vi.mock('../i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../i18n')>()),
  useT: () => (key: string) => key,
}))

import { addFavoriteFilesDialog, newWindow, openFileDialog, openWorkspace } from '../lib/actions'
import { Welcome } from './Welcome'

beforeEach(() => { vi.clearAllMocks(); workspace.roots = []; workspace.recent = []; workspace.favoriteFiles = []; workspace.activeRootId = null })
afterEach(cleanup)

it('opens the native file picker and exposes quick-open bindings', () => {
  const { rerender } = render(<Welcome />)
  expect(screen.queryByRole('heading', { name: 'Tide' })).toBeNull()
  expect(screen.getByRole('heading', { name: 'app.welcome' })).toBeTruthy()
  const quickOpen = screen.getByRole('button', { name: /welcome\.quickOpen/ })
  expect(within(quickOpen).getByText('⌘P / ⌃G / ⌘G')).toBeTruthy()
  fireEvent.click(quickOpen)
  expect(ui.openQuickOpen).not.toHaveBeenCalled()
  workspace.roots = [{ id: '/current', name: 'Current', isGitRepo: false }]
  rerender(<Welcome />)
  fireEvent.click(screen.getByRole('button', { name: /welcome\.quickOpen/ }))
  expect(ui.openQuickOpen).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: 'welcome.openFile' }))
  expect(openFileDialog).toHaveBeenCalledTimes(1)
})

it('identifies the current project, caps other recent projects at eight and delegates switching', () => {
  workspace.roots = [{ id: '/current', name: 'Current', isGitRepo: false }]
  workspace.recent = [{ path: '/current', name: 'Current' },
    ...Array.from({ length: 15 }, (_, index) => ({ path: `/repo-${index}`, name: `Project ${index}` })),
  ]
  render(<Welcome />)
  const region = screen.getByRole('region', { name: 'welcome.recent' })
  const current = within(region).getByRole('button', { name: 'welcome.currentProject: Current' })
  expect(current.getAttribute('aria-current')).toBe('true')
  expect(current.hasAttribute('data-tip')).toBe(false)
  const projects = within(region).getAllByRole('button', { name: /^Project / })
  expect(projects.map(button => button.getAttribute('aria-description'))).toEqual(Array.from({ length: 8 }, (_, index) => `/repo-${index}`))
  expect(workspace.recent).toHaveLength(16)
  fireEvent.click(projects[0])
  expect(openWorkspace).toHaveBeenCalledExactlyOnceWith('/repo-0')
  expect(workspace.setActiveRoot).not.toHaveBeenCalled()
})

it('keeps the full project name and path available for long recent entries', () => {
  const name = 'workspace-configuration-editor'
  const path = `/projects/team/development/${name}`
  workspace.recent = [{ path, name }]
  render(<Welcome />)
  const project = within(screen.getByRole('region', { name: 'welcome.recent' })).getByRole('button', { name })
  expect(project.hasAttribute('data-tip')).toBe(false)
  expect(project.getAttribute('aria-description')).toBe(path)
  expect(project.textContent).toContain('/projects/team/development/')
})

it('keeps Windows parent paths intact when the display name differs from the folder', () => {
  workspace.recent = [{ path: 'C:\\projects\\team\\repo', name: 'My project' }]
  render(<Welcome />)
  expect(screen.getByText('C:\\projects\\team\\')).toBeTruthy()
})

it('shows full parents for same-name projects and distinguishes favorites by their closest unique parents', () => {
  workspace.recent = ['one', 'two'].map(dir => ({ path: '/' + dir + '/repo', name: 'repo' }))
  workspace.favoriteFiles = workspace.recent.map(item => ({
    path: item.path + '/main.ts', name: 'main.ts', addedAt: 1,
  }))
  render(<Welcome />)
  expect(screen.getByRole('button', { name: '/one/repo' }).textContent).toContain('/one/')
  expect(screen.getByText('two/repo')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'favorites.remove /two/repo/main.ts' }))
  expect(workspace.removeFavoriteFile).toHaveBeenCalledExactlyOnceWith('/two/repo/main.ts')
  expect(workspace.removeRecent).not.toHaveBeenCalled()
})

it('removes only the selected recent folder without opening it', () => {
  workspace.recent = [{ path: '/one', name: 'One' }, { path: '/two', name: 'Two' }]
  render(<Welcome />)
  const remove = screen.getByRole('button', { name: 'projects.removeRecentTip Two' })
  fireEvent.click(remove)
  expect(workspace.removeRecent).toHaveBeenCalledExactlyOnceWith('/two')
  expect(openWorkspace).not.toHaveBeenCalled()
})

it('keeps new-window and removal actions separate from a normal project switch', () => {
  workspace.recent = [{ path: '/repo', name: 'Repo' }]
  render(<Welcome />)
  const project = within(screen.getByRole('region', { name: 'welcome.recent' })).getByRole('button', { name: 'Repo' })
  fireEvent.contextMenu(project, { clientX: 20, clientY: 30 })
  fireEvent.click(screen.getByRole('button', { name: 'projects.openInNewWindowTip' }))
  expect(newWindow).toHaveBeenCalledExactlyOnceWith('/repo')
  expect(openWorkspace).not.toHaveBeenCalled()
  fireEvent.keyDown(project, { key: 'F10', shiftKey: true })
  fireEvent.click(screen.getByRole('button', { name: 'projects.removeRecentTip' }))
  expect(workspace.removeRecent).toHaveBeenCalledExactlyOnceWith('/repo')
  expect(openWorkspace).not.toHaveBeenCalled()
})

it('shows only the current project when every recent project is open here', () => {
  workspace.roots = [{ id: '/current', name: 'Current', isGitRepo: false }]
  workspace.recent = [{ path: '/current', name: 'Current' }]
  render(<Welcome />)
  const region = screen.getByRole('region', { name: 'welcome.recent' })
  expect(within(region).queryByRole('button', { name: /projects.removeRecentTip/ })).toBeNull()
  expect(within(region).getAllByRole('button')).toHaveLength(1)
})

it('uses the active root for current project status', () => {
  workspace.roots = [{ id: '/first', name: 'First', isGitRepo: false }, { id: '/active', name: 'Active', isGitRepo: true }]
  workspace.activeRootId = '/active'
  render(<Welcome />)
  const currentProject = screen.getByRole('button', { name: 'welcome.currentProject: Active' })
  expect(currentProject.textContent).toBe('Active')
  fireEvent.click(currentProject)
  expect(workspace.setActiveRoot).toHaveBeenCalledExactlyOnceWith('/active')
  expect(openWorkspace).not.toHaveBeenCalled()
})

it('shows up to eight user-added favorite files and exposes add and more actions', () => {
  workspace.favoriteFiles = Array.from({ length: 10 }, (_, index) => ({
    path: `/repo/file-${index}.ts`, name: `file-${index}.ts`, addedAt: index,
  }))
  render(<Welcome />)
  const region = screen.getByRole('region', { name: 'favorites.title' })
  const cards = within(region).getAllByRole('button', { name: /^file-\d+\.ts$/ })
  expect(cards.map(card => card.textContent)).toEqual(Array.from({ length: 8 }, (_, index) => `file-${index}.ts`))

  fireEvent.click(within(region).getByRole('button', { name: 'favorites.addFile' }))
  expect(addFavoriteFilesDialog).toHaveBeenCalledOnce()
  fireEvent.click(within(region).getByRole('button', { name: 'favorites.more' }))
  expect(ui.setOverlay).toHaveBeenCalledWith('favorites')
})
