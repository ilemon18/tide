// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  statFile: vi.fn(),
  openFile: vi.fn(),
  revealEntry: vi.fn(),
  copyText: vi.fn(),
}))
vi.mock('../lib/ipc', () => ({ api: { statFile: mocks.statFile } }))
vi.mock('../store/tabs', () => ({ useTabs: { getState: () => ({ openFile: mocks.openFile }) } }))
vi.mock('../lib/actions', () => ({ revealEntry: mocks.revealEntry }))
vi.mock('../lib/clipboard', () => ({ copyText: mocks.copyText }))
vi.mock('../i18n', () => ({ currentLocale: () => 'en', useT: () => (key: string) => key }))
vi.mock('./FileIcon', () => ({ FileIcon: () => null }))
vi.mock('./ContextMenu', () => ({
  ContextMenu: ({ items, onClose }: { items: Array<{ type?: string; label?: string; disabled?: boolean; onClick?: () => void }>; onClose: () => void }) => <div role="menu">{items.map((item, index) => item.type === 'separator' ? <hr key={index} /> : <button key={item.label} role="menuitem" disabled={item.disabled} onClick={() => { onClose(); item.onClick?.() }}>{item.label}</button>)}</div>,
}))

import { GitGraphFiles } from './GitGraphFiles'

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  mocks.statFile.mockReset()
  mocks.openFile.mockReset()
  mocks.revealEntry.mockReset()
  mocks.copyText.mockReset()
  mocks.statFile.mockResolvedValue({ size: 1, mtime: 1 })
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it('opens files from folder rows, supports collapse, and bounds rendered list rows', () => {
  const files = Array.from({ length: 600 }, (_, index) => ({ path: `src/file-${index}.ts`, status: 'M' }))
  const select = vi.fn()
  const view = render(<GitGraphFiles root="/repo" files={files} tree selected="src/file-0.ts" onSelect={select} />)
  fireEvent.click(screen.getByRole('treeitem', { name: 'file-1.tsM' }))
  expect(select).toHaveBeenCalledWith('src/file-1.ts')
  expect(screen.getAllByRole('treeitem').length).toBeLessThan(30)
  fireEvent.keyDown(screen.getByRole('treeitem', { name: 'src' }), { key: 'ArrowLeft' })
  expect(screen.getAllByRole('treeitem')).toHaveLength(1)
  view.rerender(<GitGraphFiles root="/repo" files={files} tree={false} selected="src/file-0.ts" onSelect={select} />)
  expect(screen.getAllByRole('listitem').length).toBeLessThan(30)
})

it('opens an existing file in the editor on double-click', async () => {
  const select = vi.fn()
  render(<GitGraphFiles root="/repo" files={[{ path: 'src/file.ts', status: 'M' }]} tree={false} selected="" onSelect={select} />)
  fireEvent.doubleClick(screen.getByRole('listitem', { name: 'src/file.ts' }))
  await waitFor(() => expect(mocks.openFile).toHaveBeenCalledWith('/repo', 'src/file.ts'))
})

it('retains scroll and folded folders for more files of one revision only', () => {
  const files = Array.from({ length: 50 }, (_, i) => ({ path: `src/${i}.ts`, status: 'M' }))
  const props = { root: '/repo', revision: 'first', files, tree: true, selected: '', onSelect: vi.fn() }
  const view = render(<GitGraphFiles {...props} />)
  const list = screen.getByRole('tree')
  fireEvent.scroll(list, { target: { scrollTop: 480 } })
  view.rerender(<GitGraphFiles {...props} files={[...files, { path: 'z', status: 'A' }]} />)
  expect(list.scrollTop).toBe(480)
  fireEvent.scroll(list, { target: { scrollTop: 0 } })
  fireEvent.click(screen.getByRole('treeitem', { name: 'src' }))
  view.rerender(<GitGraphFiles {...props} files={[...files, { path: 'src/b.ts', status: 'M' }]} />)
  expect(screen.getByRole('treeitem', { name: 'src' }).getAttribute('aria-expanded')).toBe('false')
  view.rerender(<GitGraphFiles {...props} revision="second" />)
  expect(screen.getByRole('treeitem', { name: 'src' }).getAttribute('aria-expanded')).toBe('true')
})

it('keeps open and reveal disabled for a missing file while preserving path copying', async () => {
  mocks.statFile.mockRejectedValue(new Error('missing'))
  render(<GitGraphFiles root="/repo" files={[{ path: 'src/gone.ts', status: 'D' }]} tree={false} selected="" onSelect={vi.fn()} />)
  fireEvent.doubleClick(screen.getByRole('listitem', { name: 'src/gone.ts' }))
  await waitFor(() => expect(mocks.statFile).toHaveBeenCalledWith('/repo', 'src/gone.ts'))
  expect(mocks.openFile).not.toHaveBeenCalled()
  fireEvent.contextMenu(screen.getByRole('listitem', { name: 'src/gone.ts' }))
  const open = await screen.findByRole('menuitem', { name: 'diff.openFile' })
  const reveal = screen.getByRole('menuitem', { name: 'explorer.revealInFolder' })
  expect((open as HTMLButtonElement).disabled).toBe(true)
  expect((reveal as HTMLButtonElement).disabled).toBe(true)
  fireEvent.click(screen.getByRole('menuitem', { name: 'explorer.copyRelativePath' }))
  expect(mocks.copyText).toHaveBeenCalledWith('src/gone.ts', 'explorer.copyRelativePath')
  expect(mocks.openFile).not.toHaveBeenCalled()
  expect(mocks.revealEntry).not.toHaveBeenCalled()
})

it('offers editor, folder, and path actions for an existing file', async () => {
  render(<GitGraphFiles root="/repo" files={[{ path: 'src/file.ts', status: 'M' }]} tree={false} selected="" onSelect={vi.fn()} />)
  fireEvent.contextMenu(screen.getByRole('listitem', { name: 'src/file.ts' }))
  const reveal = await screen.findByRole('menuitem', { name: 'explorer.revealInFolder' })
  await waitFor(() => {
    expect((screen.getByRole('menuitem', { name: 'diff.openFile' }) as HTMLButtonElement).disabled).toBe(false)
    expect((reveal as HTMLButtonElement).disabled).toBe(false)
  })
  fireEvent.click(screen.getByRole('menuitem', { name: 'explorer.copyAbsolutePath' }))
  expect(mocks.copyText).toHaveBeenCalledWith('/repo/src/file.ts', 'explorer.copyAbsolutePath')
  fireEvent.contextMenu(screen.getByRole('listitem', { name: 'src/file.ts' }))
  const openReveal = await screen.findByRole('menuitem', { name: 'explorer.revealInFolder' })
  await waitFor(() => expect((openReveal as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(openReveal)
  await waitFor(() => expect(mocks.revealEntry).toHaveBeenCalledWith('/repo', 'src/file.ts'))
})
