// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const { workspace, ui } = vi.hoisted(() => ({ workspace: {
  roots: [] as { id: string; name: string; isGitRepo: boolean }[],
  recent: [] as { path: string; name: string }[],
  favoriteFiles: [] as { path: string; name: string; addedAt: number }[],
  activeRootId: null as string | null,
  setActiveRoot: vi.fn(), removeRecent: vi.fn(),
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
  openSettings: vi.fn(),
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

import { addFavoriteFilesDialog, newWindow, openFileDialog, openSettings, openWorkspace } from '../lib/actions'
import { api } from '../lib/ipc'
import { Welcome } from './Welcome'

beforeEach(() => { vi.clearAllMocks(); workspace.roots = []; workspace.recent = []; workspace.favoriteFiles = []; workspace.activeRootId = null })
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  localStorage.removeItem('tide.welcome.guide.v1')
})

it('puts Open file before Open folder and opens the native picker', () => {
  render(<Welcome />)
  const buttons = screen.getAllByRole('button')
  expect(buttons[0].textContent).toContain('welcome.openFile')
  expect(buttons[1].textContent).toContain('welcome.openFolder')
  expect(screen.getByText('welcome.commandPalette').closest('button')?.className).not.toContain('col-span-2')
  fireEvent.click(buttons[0])
  expect(openFileDialog).toHaveBeenCalledTimes(1)
})

it('stacks every shortcut binding under its label in a pane-driven grid', () => {
  render(<Welcome />)
  const label = screen.getByText('welcome.quickOpen')
  const card = label.closest('button')!
  const copy = label.parentElement!
  expect(copy.className).toContain('flex-col')
  expect(label.className).toContain('break-words')
  expect(label.className).not.toContain('whitespace-nowrap')
  const keys = within(card).getByText('⌘P / ⌃G / ⌘G')
  expect(keys.className).toContain('break-words')
  expect(keys.className).not.toContain('whitespace-nowrap')
  expect(card.parentElement?.className).toContain('welcome-shortcut-grid')
  expect(card.parentElement?.parentElement?.className).toContain('welcome-shortcuts')
})

it('shares the heading with the current project, caps recents at twelve and delegates switching', () => {
  workspace.roots = [{ id: '/current', name: 'Current', isGitRepo: false }]
  workspace.recent = [{ path: '/current', name: 'Current' },
    ...Array.from({ length: 15 }, (_, index) => ({ path: `/repo-${index}`, name: `Project ${index}` })),
  ]
  render(<Welcome />)
  const region = screen.getByRole('region', { name: 'welcome.recent' })
  const current = within(region).getByRole('button', { name: 'welcome.currentProject: Current' })
  expect(current.getAttribute('aria-current')).toBe('true')
  expect(within(region).getByRole('heading', { name: 'welcome.recent' }).parentElement?.contains(current)).toBe(true)
  const projects = within(region.querySelector<HTMLElement>('.welcome-project-grid')!).getAllByRole('button', { name: /^Project / })
  expect(projects.map(button => button.textContent)).toEqual(Array.from({ length: 12 }, (_, index) => `Project ${index}`))
  expect(projects[0].getAttribute('data-tip')).toBe('/repo-0')
  fireEvent.click(projects[0])
  expect(openWorkspace).toHaveBeenCalledExactlyOnceWith('/repo-0')
  expect(workspace.setActiveRoot).not.toHaveBeenCalled()
})

it('removes only the selected recent folder without opening it', () => {
  workspace.recent = [{ path: '/one', name: 'One' }, { path: '/two', name: 'Two' }]
  render(<Welcome />)
  const remove = screen.getByRole('button', { name: 'projects.removeRecentTip Two' })
  expect(remove.classList.contains('opacity-0')).toBe(true)
  expect(remove.classList.contains('group-hover:opacity-100')).toBe(true)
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

it('retains current project status without an empty grid when every recent project is open here', () => {
  workspace.roots = [{ id: '/current', name: 'Current', isGitRepo: false }]
  workspace.recent = [{ path: '/current', name: 'Current' }]
  render(<Welcome />)
  const region = screen.getByRole('region', { name: 'welcome.recent' })
  expect(region.querySelector('.welcome-project-grid')).toBeNull()
  expect(within(region).getAllByRole('button')).toHaveLength(1)
})

it('uses the active root for current project status', () => {
  workspace.roots = [{ id: '/first', name: 'First', isGitRepo: false }, { id: '/active', name: 'Active', isGitRepo: true }]
  workspace.activeRootId = '/active'
  render(<Welcome />)
  fireEvent.click(screen.getByRole('button', { name: 'welcome.currentProject: Active' }))
  expect(workspace.setActiveRoot).toHaveBeenCalledExactlyOnceWith('/active')
  expect(openWorkspace).not.toHaveBeenCalled()
})

it('shows up to eight user-added favorite files and exposes add and more actions', () => {
  workspace.favoriteFiles = Array.from({ length: 10 }, (_, index) => ({
    path: `/repo/file-${index}.ts`, name: `file-${index}.ts`, addedAt: index,
  }))
  render(<Welcome />)
  const region = screen.getByRole('region', { name: 'favorites.title' })
  const cards = within(region.querySelector<HTMLElement>('.welcome-project-grid')!).getAllByRole('button', { name: /^file-\d+\.ts$/ })
  expect(cards.map(card => card.textContent)).toEqual(Array.from({ length: 8 }, (_, index) => `file-${index}.ts`))

  fireEvent.click(within(region).getByRole('button', { name: 'favorites.addFile' }))
  expect(addFavoriteFilesDialog).toHaveBeenCalledOnce()
  fireEvent.click(within(region).getByRole('button', { name: 'favorites.more' }))
  expect(ui.setOverlay).toHaveBeenCalledWith('favorites')
})

it('shows first-use shortcuts and scans local tools only on request, with retry', async () => {
  const scan = vi.spyOn(api, 'welcomeTools').mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce([['Git', true], ['Python', false]])
  render(<Welcome />)
  const guide = within(screen.getByRole('region', { name: 'welcome.guide' }))
  expect(guide.getByText('commands.view.search')).toBeTruthy()
  expect(scan).not.toHaveBeenCalled()
  fireEvent.click(guide.getByRole('button', { name: 'welcome.scan' }))
  expect(await guide.findByText('welcome.scanFailed')).toBeTruthy()
  fireEvent.click(guide.getByRole('button', { name: 'welcome.rescan' }))
  expect((await guide.findByText('Git')).textContent).toContain('welcome.found')
  expect(guide.getByText('Python').textContent).toContain('welcome.missing')
  expect(guide.queryByText('welcome.scanFailed')).toBeNull()
  fireEvent.click(guide.getByRole('button', { name: 'settings.editor.recovery' }))
  expect(openSettings).toHaveBeenCalledWith('editor')
})

it('remembers hiding the first-use guide and keeps the toggle available', () => {
  const first = render(<Welcome />)
  fireEvent.click(screen.getByRole('button', { name: 'welcome.guide' }))
  first.unmount()
  render(<Welcome />)
  expect(screen.queryByText('welcome.guideHint')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'welcome.guide' }))
  expect(screen.getByText('welcome.guideHint')).toBeTruthy()
})
