// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const { workspace, ui, tabs, copy, actions } = vi.hoisted(() => ({
  workspace: {
    favoriteFiles: [
      { path: '/repo/src/Alpha.ts', name: 'Alpha.ts', addedAt: 1 },
      { path: '/repo/src/Beta.ts', name: 'Beta.ts', addedAt: 2 },
    ],
    roots: [{ id: '/repo' }],
    recent: [{ path: '/repo', name: 'repo', openedAt: 1 }],
    removeFavoriteFile: vi.fn(),
    deleteFavoriteFile: vi.fn(),
  },
  ui: {
    setOverlay: vi.fn(),
    confirm: vi.fn().mockResolvedValue(true),
    confirmReq: null as object | null,
    unsavedReq: null as object | null,
    promptReq: null as object | null,
  },
  tabs: { openFile: vi.fn(), openExternalFile: vi.fn(), tabs: [] as { kind: string; dirty: boolean }[] },
  copy: vi.fn(),
  actions: { addFavoriteFilesDialog: vi.fn(), revealFavoriteFile: vi.fn() },
}))

vi.mock('../store/workspace', () => ({
  useWorkspace: Object.assign((selector: (state: typeof workspace) => unknown) => selector(workspace), {
    getState: () => workspace,
  }),
}))
vi.mock('../store/ui', () => ({
  useUi: Object.assign((selector: (state: typeof ui) => unknown) => selector(ui), {
    getState: () => ui,
  }),
}))
vi.mock('../store/tabs', () => ({ useTabs: { getState: () => tabs } }))
vi.mock('../lib/actions', () => actions)
vi.mock('../lib/clipboard', () => ({ copyText: copy }))
vi.mock('./FileIcon', () => ({ FileIcon: () => null }))
vi.mock('../i18n', async importOriginal => ({
  ...(await importOriginal<typeof import('../i18n')>()),
  useT: () => (key: string) => key,
}))

import { FavoriteFilesDialog } from './FavoriteFilesDialog'

beforeEach(() => {
  vi.clearAllMocks()
  ui.confirm.mockResolvedValue(true)
  ui.confirmReq = null
  ui.unsavedReq = null
  ui.promptReq = null
})
afterEach(cleanup)

it('keeps an accessible name without rendering a visible title', () => {
  render(<FavoriteFilesDialog />)
  const dialog = screen.getByRole('dialog', { name: 'favorites.title' })
  expect(dialog).toBeTruthy()
  expect(dialog.getAttribute('aria-keyshortcuts')).toBe('ArrowUp ArrowDown Enter Escape')
  expect(screen.queryByRole('heading', { name: 'favorites.title' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'common.close' })).toBeNull()
})

it('places a compact icon-only add action to the right of search and keeps borderless shortcut hints', () => {
  render(<FavoriteFilesDialog />)
  const input = screen.getByPlaceholderText('favorites.search')
  const add = screen.getByRole('button', { name: 'favorites.addFile' })
  expect(add.getAttribute('data-tip')).toBe('favorites.addFile')
  expect(add.textContent).toBe('')
  expect(add.parentElement).toBe(input.parentElement?.parentElement)
  expect(add.previousElementSibling).toBe(input.parentElement)
  fireEvent.click(add)
  expect(actions.addFavoriteFilesDialog).toHaveBeenCalledOnce()
  expect(screen.getByText('favorites.shortcutNavigate')).toBeTruthy()
  expect(screen.getByText('favorites.shortcutSelect')).toBeTruthy()
  expect(screen.getByText('favorites.shortcutClose')).toBeTruthy()
  expect(document.querySelectorAll('kbd')).toHaveLength(4)
})

it('filters the saved list and opens a selected file from the matching project', () => {
  render(<FavoriteFilesDialog />)
  fireEvent.change(screen.getByPlaceholderText('favorites.search'), { target: { value: 'beta' } })
  expect(screen.queryByText('Alpha.ts')).toBeNull()
  fireEvent.click(screen.getByText('Beta.ts'))
  expect(tabs.openFile).toHaveBeenCalledWith('/repo', 'src/Beta.ts')
  expect(ui.setOverlay).toHaveBeenCalledWith(null)
})

it('navigates with the arrow keys and opens with Enter', () => {
  render(<FavoriteFilesDialog />)
  const input = screen.getByPlaceholderText('favorites.search')
  fireEvent.keyDown(input, { key: 'ArrowDown' })
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(tabs.openFile).toHaveBeenCalledWith('/repo', 'src/Beta.ts')
  expect(ui.setOverlay).toHaveBeenCalledWith(null)
})

it('closes with Escape from a focused control inside the dialog', () => {
  render(<FavoriteFilesDialog />)
  const input = screen.getByPlaceholderText('favorites.search')
  fireEvent.keyDown(input, { key: 'Escape' })
  expect(ui.setOverlay).toHaveBeenCalledTimes(1)
  expect(ui.setOverlay).toHaveBeenCalledWith(null)
})

it('leaves Escape to an open context menu or confirmation before closing the dialog', async () => {
  render(<FavoriteFilesDialog />)
  const input = screen.getByPlaceholderText('favorites.search')
  const row = screen.getByText('Alpha.ts').closest('button')!

  fireEvent.contextMenu(row, { clientX: 24, clientY: 32 })
  expect(screen.getByRole('menu')).toBeTruthy()
  fireEvent.keyDown(input, { key: 'Escape' })
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
  expect(ui.setOverlay).not.toHaveBeenCalled()

  ui.confirmReq = { title: 'Confirm' }
  fireEvent.keyDown(input, { key: 'Escape' })
  expect(ui.setOverlay).not.toHaveBeenCalled()
})

it('offers removal, path copying and confirmed local deletion from the context menu', async () => {
  render(<FavoriteFilesDialog />)
  expect(screen.getByText('/repo/src/Alpha.ts')).toBeTruthy()
  const row = screen.getByText('Alpha.ts').closest('button')!
  fireEvent.contextMenu(row, { clientX: 24, clientY: 32 })
  fireEvent.click(screen.getByRole('button', { name: 'explorer.copyRelativePath' }))
  expect(copy).toHaveBeenCalledWith('src/Alpha.ts', 'explorer.copyRelativePath')

  fireEvent.contextMenu(row, { clientX: 24, clientY: 32 })
  fireEvent.click(screen.getByRole('button', { name: 'explorer.revealInFolder' }))
  expect(actions.revealFavoriteFile).toHaveBeenCalledWith('/repo/src/Alpha.ts')

  fireEvent.contextMenu(row, { clientX: 24, clientY: 32 })
  fireEvent.click(screen.getByRole('button', { name: 'favorites.remove' }))
  expect(workspace.removeFavoriteFile).toHaveBeenCalledWith('/repo/src/Alpha.ts')

  fireEvent.contextMenu(row, { clientX: 24, clientY: 32 })
  fireEvent.click(screen.getByRole('button', { name: 'common.delete' }))
  await waitFor(() => expect(ui.confirm).toHaveBeenCalledWith(expect.objectContaining({ danger: true })))
  expect(workspace.deleteFavoriteFile).toHaveBeenCalledWith('/repo/src/Alpha.ts')
})
