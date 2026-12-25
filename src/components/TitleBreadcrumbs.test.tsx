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
  useT: () => (key: string, params: Record<string, string | number> = {}) => {
    const messages: Record<string, string> = {
      'titlebar.goToSymbol': 'Go to {name}',
      'titlebar.showHiddenPath': 'Show {path} in Explorer',
      'titlebar.hiddenSymbols': 'Hidden enclosing symbols: {path}',
    }
    return (messages[key] ?? key).replace(/\{(\w+)\}/g, (_match, name: string) =>
      String(params[name] ?? ''),
    )
  },
}))
vi.mock('./SymbolGlyph', () => ({
  SymbolGlyph: ({ kind }: { kind: string }) => <span data-glyph={kind} />,
}))

import { useCursorSymbol } from '../store/cursorSymbol'
import { TitleBreadcrumbs, type TitleBreadcrumb } from './TitleBreadcrumbs'

let available = 1000
let widthOf = (text: string) => text.length * 10 + 20

const rect = (width: number): DOMRect =>
  ({
    x: 0,
    y: 0,
    width,
    height: 20,
    top: 0,
    left: 0,
    right: width,
    bottom: 20,
    toJSON: () => ({}),
  }) as DOMRect

function crumbs(...labels: string[]): TitleBreadcrumb[] {
  return labels.map((label, index) => ({
    label,
    rel: labels.slice(0, index + 1).join('/'),
    isDir: index < labels.length - 1,
  }))
}

const defaultCrumbs = () => crumbs('src', 'components', 'agent', 'AgentChat.tsx')

function showPath(tabId = 't1', groupId = 'primary') {
  useCursorSymbol.getState().set(groupId, {
    tabId,
    path: [
      { id: 'class:1', name: 'Alpha', kind: 'class', line: 1, column: 1 },
      { id: 'method:2', name: 'gamma', kind: 'method', line: 8, column: 3 },
    ],
  })
}

function renderTrail(overrides: Partial<React.ComponentProps<typeof TitleBreadcrumbs>> = {}) {
  return render(
    <TitleBreadcrumbs
      crumbs={defaultCrumbs()}
      root="/repo"
      menu={null}
      onOpenMenu={() => {}}
      onReveal={() => {}}
      {...overrides}
    />,
  )
}

beforeEach(() => {
  available = 1000
  widthOf = (text) => text.length * 10 + 20
  useCursorSymbol.getState().clear()
  tabs.activeId = 't1'
  tabs.activeGroupId = 'primary'
  tabs.jumpToLine.mockClear()
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: Element,
  ) {
    if (this.hasAttribute('data-breadcrumb-measure-item')) {
      return rect(widthOf(this.getAttribute('data-measure-text') ?? ''))
    }
    if (this.hasAttribute('data-breadcrumb-measure-overflow')) return rect(widthOf('…'))
    if (this.hasAttribute('data-breadcrumb-trail')) return rect(available)
    return rect(0)
  })
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(function (this: Element) {
    return this.hasAttribute('data-breadcrumb-trail') ? available : 0
  })
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
})

afterEach(() => {
  cleanup()
  useCursorSymbol.getState().clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('renders the complete path when it fits', () => {
  const { container } = renderTrail()

  expect(screen.getByTestId('title-breadcrumbs').textContent).toMatch(/^src›components›agent›AgentChat\.tsx/)
  expect(screen.getByRole('button', { name: 'src' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'components' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'agent' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'AgentChat.tsx' })).toBeTruthy()
  expect(container.querySelector('[data-breadcrumb-overflow]')).toBeNull()
})

it('folds the middle and keeps the file name when space shrinks', () => {
  available = 160
  renderTrail()

  expect(screen.getByTestId('title-breadcrumbs').textContent).toMatch(/^…›AgentChat\.tsx/)
  expect(screen.queryByRole('button', { name: 'src' })).toBeNull()
  expect(screen.getByRole('button', { name: 'AgentChat.tsx' })).toBeTruthy()
  expect(
    screen.getByRole('button', { name: 'Show src › components › agent in Explorer' }),
  ).toBeTruthy()
})

it('reveals the first hidden directory from the overflow marker and keeps the caret path', () => {
  available = 160
  showPath()
  const onReveal = vi.fn()
  const onOpenMenu = vi.fn()
  renderTrail({ onReveal, onOpenMenu })

  fireEvent.click(
    screen.getByRole('button', { name: 'Show src › components › agent in Explorer' }),
  )

  expect(onReveal).toHaveBeenCalledWith('/repo', 'src', true, { center: true })
  expect(onOpenMenu).toHaveBeenCalledWith(null)
  expect(useCursorSymbol.getState().byGroup.primary?.path).toHaveLength(2)
})

it('keeps the sibling menu on ordinary path crumbs', () => {
  const onOpenMenu = vi.fn()
  renderTrail({ onOpenMenu })

  fireEvent.click(screen.getByRole('button', { name: 'src' }))

  expect(onOpenMenu).toHaveBeenCalledWith(
    expect.objectContaining({ root: '/repo', rel: 'src' }),
  )
})

it('turns the overflow marker into a passive hint when only symbols are hidden', () => {
  available = 170
  showPath()
  renderTrail({ crumbs: crumbs('AgentChat.tsx') })

  expect(screen.getByRole('button', { name: 'AgentChat.tsx' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Go to gamma' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Go to Alpha' })).toBeNull()
  expect(
    screen.getByRole('img', { name: 'Hidden enclosing symbols: Alpha' }),
  ).toBeTruthy()
})

it('jumps to a symbol and keeps the caret path', () => {
  showPath()
  renderTrail()

  fireEvent.click(screen.getByRole('button', { name: 'Go to gamma' }))

  expect(tabs.jumpToLine).toHaveBeenCalledWith(8, 3)
  expect(useCursorSymbol.getState().byGroup.primary?.path[1].name).toBe('gamma')
})

it('does not render symbols from another tab or pane', () => {
  showPath('t2')
  const { unmount } = renderTrail()
  expect(screen.queryByRole('button', { name: 'Go to gamma' })).toBeNull()
  unmount()
  useCursorSymbol.getState().clear()

  tabs.activeGroupId = 'secondary'
  showPath('t2', 'secondary')
  renderTrail()
  expect(screen.queryByRole('button', { name: 'Go to gamma' })).toBeNull()
})

it('renders the active pane symbols after switching panes', () => {
  showPath('t1', 'secondary')
  tabs.activeGroupId = 'secondary'
  renderTrail()

  expect(screen.getByRole('button', { name: 'Go to gamma' })).toBeTruthy()
})

it('keeps the caret symbol path when the pointer leaves the trail', () => {
  showPath()
  renderTrail()

  fireEvent.mouseLeave(screen.getByTestId('title-breadcrumbs'))

  expect(screen.getByRole('button', { name: 'Go to gamma' })).toBeTruthy()
})
