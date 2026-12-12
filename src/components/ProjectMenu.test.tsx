// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  workspace: { roots: [{ id: '/repo', isGitRepo: true }] },
  git: { statuses: { '/repo': { isRepo: true, operation: null, conflicts: [] } }, revisions: {} as Record<string, number>, busy: null as string | null },
  confirm: vi.fn().mockResolvedValue(true),
  hideApplication: vi.fn().mockResolvedValue(undefined),
  quitApp: vi.fn().mockResolvedValue(undefined),
  emitTo: vi.fn().mockResolvedValue(undefined),
  openProjectDirectory: vi.fn(),
  openProjectTerminal: vi.fn(),
  newEntry: vi.fn(),
  newWindow: vi.fn(),
  openSettings: vi.fn(),
  setFullscreen: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@tauri-apps/api/event', () => ({ emitTo: mocks.emitTo }))
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({
  label: 'main', isFullscreen: () => Promise.resolve(false), setFullscreen: mocks.setFullscreen,
}) }))
vi.mock('../i18n', () => ({ useT: () => (key: string) => key }))
vi.mock('../lib/ipc', () => ({ api: { hideApplication: mocks.hideApplication, quitApp: mocks.quitApp, gitStashCount: vi.fn().mockResolvedValue(0) }, errorText: String }))
vi.mock('../lib/actions', () => ({
  openProjectDirectory: mocks.openProjectDirectory,
  openProjectTerminal: mocks.openProjectTerminal,
  newEntry: mocks.newEntry,
  newWindow: mocks.newWindow,
  openSettings: mocks.openSettings,
}))
vi.mock('../store/git', () => ({ useGit: (select: (state: typeof mocks.git) => unknown) => select(mocks.git) }))
vi.mock('../store/ui', () => ({ useUi: { getState: () => ({ confirm: mocks.confirm, toast: vi.fn() }) } }))
vi.mock('../store/workspace', () => ({ useWorkspace: (select: (state: typeof mocks.workspace) => unknown) => select(mocks.workspace) }))

import { ProjectMenu } from './ProjectMenu'

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function renderMenu() {
  return render(<ProjectMenu root="/repo" x={24} y={32} onClose={vi.fn()} />)
}

it('keeps app actions at the top and nests Git commands in a submenu', async () => {
  renderMenu()

  const menu = screen.getByRole('menu')
  const buttons = Array.from(menu.querySelectorAll('button')).map(button => button.textContent)
  expect(buttons.slice(0, 3)).toEqual([
    'titlebar.newWindowTip',
    'projectMenu.fullscreen',
    'projectMenu.hideApp',
  ])

  fireEvent.mouseEnter(screen.getByRole('button', { name: 'projectMenu.git' }))
  fireEvent.click(await screen.findByRole('button', { name: 'git.graph.title' }))
  await waitFor(() => expect(mocks.emitTo).toHaveBeenCalledWith('main', 'git:menu', 'graph'))
})

it('routes keyboard activation to the open Git submenu only', async () => {
  renderMenu()
  fireEvent.mouseEnter(screen.getByRole('button', { name: 'projectMenu.git' }))
  await screen.findByRole('button', { name: 'git.graph.title' })

  fireEvent.keyDown(document, { key: 'ArrowDown' })
  fireEvent.keyDown(document, { key: 'Enter' })

  await waitFor(() => expect(mocks.emitTo).toHaveBeenCalledExactlyOnceWith('main', 'git:menu', 'graph'))
  expect(mocks.openProjectDirectory).not.toHaveBeenCalled()
})

it('routes the single Git Stash menu item to the stash browser', async () => {
  renderMenu()
  fireEvent.mouseEnter(screen.getByRole('button', { name: 'projectMenu.git' }))
  fireEvent.click(await screen.findByRole('button', { name: 'git.graph.stashLabel' }))

  await waitFor(() => expect(mocks.emitTo).toHaveBeenCalledExactlyOnceWith('main', 'git:menu', 'stash'))
})

it('opens About from its menu entry and confirms a complete quit', async () => {
  renderMenu()

  fireEvent.click(screen.getByRole('button', { name: 'app.settings' }))
  expect(mocks.openSettings).toHaveBeenCalledWith()
  fireEvent.click(screen.getByRole('button', { name: 'settings.section.about.label' }))
  expect(mocks.openSettings).toHaveBeenCalledWith('about')

  fireEvent.click(screen.getByRole('button', { name: 'projectMenu.quitApp' }))
  await waitFor(() => expect(mocks.confirm).toHaveBeenCalledWith({
    title: 'projectMenu.quitTitle',
    message: 'projectMenu.quitMessage',
    confirmText: 'projectMenu.quitConfirm',
    danger: true,
  }))
  await waitFor(() => expect(mocks.quitApp).toHaveBeenCalledOnce())
})

it('hides the application and toggles full screen', async () => {
  renderMenu()
  fireEvent.click(screen.getByRole('button', { name: 'projectMenu.hideApp' }))
  await waitFor(() => expect(mocks.hideApplication).toHaveBeenCalledOnce())
  fireEvent.click(screen.getByRole('button', { name: 'projectMenu.fullscreen' }))
  await waitFor(() => expect(mocks.setFullscreen).toHaveBeenCalledWith(true))
})
