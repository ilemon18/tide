// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { ComponentProps } from 'react'
import type { Tab } from '../store/tabs'

vi.mock('../lib/useShortcut', () => ({ useShortcut: (id: string) => id === 'editor.format' ? '⇧⌥F' : id === 'editor.definition' ? 'F12' : '⇧F12' }))

import { EditorContextMenu } from './EditorContextMenu'

const symbol = { name: 'KbArticleSaveAction', from: 12, to: 32 }

const tab = (overrides: Partial<Tab> = {}): Tab => ({
  id: 'file',
  kind: 'file',
  root: '/repo',
  rel: 'src/App.tsx',
  name: 'App.tsx',
  dirty: false,
  readOnly: false,
  pinned: false,
  temporary: false,
  tier: 'full',
  mtime: 0,
  ...overrides,
})

afterEach(cleanup)

function renderMenu(overrides: Partial<ComponentProps<typeof EditorContextMenu>> = {}) {
  return render(
    <EditorContextMenu
      x={20}
      y={30}
      tab={tab()}
      editingDisabled={false}
      formatting={false}
      symbol={symbol}
      hasSelection
      canFavorite={false}
      isFavorite={false}
      onToggleFavorite={vi.fn()}
      onSave={vi.fn()}
      onSaveWithoutFormatting={vi.fn()}
      onSaveAndFormat={vi.fn()}
      onFormat={vi.fn()}
      onDefinition={vi.fn()}
      onFindReferences={vi.fn()}
      onCopy={vi.fn()}
      onCut={vi.fn()}
      onPaste={vi.fn()}
      onCopyRelativePath={vi.fn()}
      onCopyAbsolutePath={vi.fn()}
      onRevealInFolder={vi.fn()}
      onClose={vi.fn()}
      {...overrides}
    />,
  )
}

it('offers Format current file and invokes the callback', () => {
  const onFormat = vi.fn()
  renderMenu({ onFormat })
  const item = screen.getByRole('button', { name: /Format current file/ })
  expect((item as HTMLButtonElement).disabled).toBe(false)
  expect(screen.getByText('⇧⌥F')).toBeTruthy()
  fireEvent.click(item)
  expect(onFormat).toHaveBeenCalledOnce()
})

it('disables formatting for a read-only editor', () => {
  renderMenu({ tab: tab({ readOnly: true }), editingDisabled: true })
  expect((screen.getByRole('button', { name: /Format current file/ }) as HTMLButtonElement).disabled).toBe(true)
})

it('offers favorite toggle, save, and save-and-format actions for an opened file', () => {
  const onToggleFavorite = vi.fn()
  const onSave = vi.fn()
  const onSaveWithoutFormatting = vi.fn()
  const onSaveAndFormat = vi.fn()
  renderMenu({ canFavorite: true, isFavorite: true, onToggleFavorite, onSave, onSaveWithoutFormatting, onSaveAndFormat })

  fireEvent.click(screen.getByRole('button', { name: /Remove from favorites/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  fireEvent.click(screen.getByRole('button', { name: 'Save without formatting' }))
  fireEvent.click(screen.getByRole('button', { name: 'Save and Format' }))

  expect(onToggleFavorite).toHaveBeenCalledOnce()
  expect(onSave).toHaveBeenCalledOnce()
  expect(onSaveWithoutFormatting).toHaveBeenCalledOnce()
  expect(onSaveAndFormat).toHaveBeenCalledOnce()
})

it('offers Go to references for an identifier and invokes the callback', () => {
  const onDefinition = vi.fn()
  renderMenu({ onDefinition })
  fireEvent.click(screen.getByRole('button', { name: /Go to Definition/ }))
  expect(onDefinition).toHaveBeenCalledOnce()
  cleanup()
  const onFindReferences = vi.fn()
  renderMenu({ onFindReferences })
  const item = screen.getByRole('button', { name: /Go to references/ })
  expect((item as HTMLButtonElement).disabled).toBe(false)
  expect(screen.getByText(symbol.name)).toBeTruthy()
  fireEvent.click(item)
  expect(onFindReferences).toHaveBeenCalledOnce()
})

it('disables Go to references without an identifier under the cursor', () => {
  renderMenu({ symbol: null })
  expect((screen.getByRole('button', { name: /Go to references/ }) as HTMLButtonElement).disabled).toBe(true)
})

it('offers clipboard and file actions and invokes each callback', () => {
  const props = {
    onCopy: vi.fn(),
    onCut: vi.fn(),
    onPaste: vi.fn(),
    onCopyRelativePath: vi.fn(),
    onCopyAbsolutePath: vi.fn(),
    onRevealInFolder: vi.fn(),
  }
  const actions = [
    ['Copy', props.onCopy], ['Cut', props.onCut], ['Paste', props.onPaste],
    ['Copy relative path', props.onCopyRelativePath], ['Copy absolute path', props.onCopyAbsolutePath],
    ['Show in Folder', props.onRevealInFolder],
  ] as const
  for (const [label, callback] of actions) {
    renderMenu(props)
    fireEvent.click(screen.getByRole('button', { name: label }))
    expect(callback).toHaveBeenCalledOnce()
    cleanup()
  }
})

it('disables cut and paste for read-only tabs and relative paths for external files', () => {
  renderMenu({ tab: tab({ external: true, rel: '', readOnly: true }), editingDisabled: true, hasSelection: true })
  for (const label of ['Cut', 'Paste', 'Copy relative path']) {
    expect((screen.getByRole('button', { name: label }) as HTMLButtonElement).disabled).toBe(true)
  }
  expect((screen.getByRole('button', { name: 'Copy' }) as HTMLButtonElement).disabled).toBe(false)
  expect((screen.getByRole('button', { name: 'Copy absolute path' }) as HTMLButtonElement).disabled).toBe(false)
  expect((screen.getByRole('button', { name: 'Show in Folder' }) as HTMLButtonElement).disabled).toBe(false)
})
