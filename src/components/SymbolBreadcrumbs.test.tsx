// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const tabs = vi.hoisted(() => ({
  activeId: 't1' as string | null,
  activeGroupId: 'primary' as string,
  tabs: [
    {
      id: 't1',
      kind: 'file' as const,
      rel: 'src/EditorHost.tsx',
      name: 'EditorHost.tsx',
      tier: 'full' as const,
      external: false,
      preview: false,
    },
  ],
  jumpToLine: vi.fn(),
}))

vi.mock('../store/tabs', () => {
  const useTabs = (selector: (state: typeof tabs) => unknown) => selector(tabs)
  return { useTabs: Object.assign(useTabs, { getState: () => tabs }) }
})

vi.mock('../i18n', () => ({
  useT: () => (key: string, params: Record<string, string | number> = {}) =>
    key === 'titlebar.goToSymbol' ? `Go to ${params.name}` : key,
}))
vi.mock('./SymbolGlyph', () => ({
  SymbolGlyph: ({ kind }: { kind: string }) => <span data-glyph={kind} />,
}))

import { SymbolBreadcrumbs } from './SymbolBreadcrumbs'
import { HOVER_SYMBOL_CLEAR_DELAY, useHoverSymbol } from '../store/hoverSymbol'

function showPath(tabId = 't1', groupId = 'primary') {
  useHoverSymbol.getState().show({
    tabId,
    groupId,
    path: [
      { id: 'class:1', name: 'Alpha', kind: 'class', line: 1, column: 1 },
      { id: 'method:2', name: 'gamma', kind: 'method', line: 8, column: 3 },
    ],
  })
}

beforeEach(() => {
  useHoverSymbol.getState().clear()
  tabs.activeId = 't1'
  tabs.activeGroupId = 'primary'
  tabs.jumpToLine.mockClear()
})

afterEach(() => {
  cleanup()
  useHoverSymbol.getState().clear()
})

it('renders the class › method path', () => {
  showPath()
  render(<SymbolBreadcrumbs />)

  expect(screen.getByTestId('symbol-breadcrumbs')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Go to Alpha' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Go to gamma' })).toBeTruthy()
  expect(screen.getByText('gamma')).toBeTruthy()
})

it('jumps to the member and clears the hover state', () => {
  showPath()
  render(<SymbolBreadcrumbs />)

  fireEvent.click(screen.getByRole('button', { name: 'Go to gamma' }))

  expect(tabs.jumpToLine).toHaveBeenCalledWith(8, 3)
  expect(useHoverSymbol.getState().hover).toBeNull()
})

it('does not render when the hovered tab is not active', () => {
  showPath('t2')
  render(<SymbolBreadcrumbs />)

  expect(screen.queryByTestId('symbol-breadcrumbs')).toBeNull()
})

it('does not render when the hovered pane is not active', () => {
  showPath('t1', 'secondary')
  render(<SymbolBreadcrumbs />)

  expect(screen.queryByTestId('symbol-breadcrumbs')).toBeNull()
})

it('keeps the path while the pointer is in the title bar and clears it after leaving', () => {
  showPath()
  const keep = vi.spyOn(useHoverSymbol.getState(), 'keep')
  const scheduleClear = vi.spyOn(useHoverSymbol.getState(), 'scheduleClear')
  render(<SymbolBreadcrumbs />)

  const root = screen.getByTestId('symbol-breadcrumbs')
  fireEvent.mouseEnter(root)
  expect(keep).toHaveBeenCalledTimes(1)

  fireEvent.mouseLeave(root)
  expect(scheduleClear).toHaveBeenCalledWith(HOVER_SYMBOL_CLEAR_DELAY)
})
