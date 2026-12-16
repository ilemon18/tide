// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

type TestTab = {
  id: string
  root: string
  rel: string
  name?: string
  kind?: 'file' | 'untitled' | 'welcome' | 'settings' | 'chat'
  tier?: 'full' | 'preview'
  external?: boolean
  preview?: boolean
}

const { state, actions, startDragging } = vi.hoisted(() => ({
  state: {
    workspace: {
      roots: [{ id: '/repo', name: 'flash' }],
      activeRootId: '/repo' as string | null,
    },
    tabs: {
      tabs: [] as TestTab[],
      activeId: null as string | null,
      activeGroupId: 'primary',
    },
  },
  actions: {
    revealInExplorer: vi.fn(),
    jumpToLine: vi.fn(),
  },
  startDragging: vi.fn().mockResolvedValue(undefined),
}))
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ startDragging }) }))

let available = 1000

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

vi.mock('../store/workspace', () => ({
  useWorkspace: (select: (value: typeof state.workspace) => unknown) => select(state.workspace),
}))
vi.mock('../store/tabs', () => ({
  useTabs: Object.assign(
    (select: (value: typeof state.tabs) => unknown) => select(state.tabs),
    { getState: () => ({ jumpToLine: actions.jumpToLine }) },
  ),
}))
vi.mock('../lib/actions', () => ({ revealInExplorer: actions.revealInExplorer }))
vi.mock('../i18n', () => {
  const messages: Record<string, string> = {
    'titlebar.goToSymbol': 'Go to {name}',
    'titlebar.showHiddenPath': 'Show {path} in Explorer',
    'titlebar.hiddenSymbols': 'Hidden enclosing symbols: {path}',
  }
  return {
    useT: () => (key: string, params: Record<string, string | number> = {}) =>
      (messages[key] ?? key).replace(/\{(\w+)\}/g, (_match: string, name: string) => String(params[name] ?? '')),
  }
})
vi.mock('./BreadcrumbMenu', () => ({
  BreadcrumbMenu: ({ rel }: { rel: string }) => <div data-testid={`breadcrumb-menu-${rel}`} />,
}))
vi.mock('./SymbolGlyph', () => ({ SymbolGlyph: () => null }))

import { useCursorSymbol } from '../store/cursorSymbol'
import { ActiveBreadcrumbs } from './ActiveBreadcrumbs'
import { revealInExplorer } from '../lib/actions'

function openFile(rel: string) {
  state.tabs.tabs = [{
    id: 't1',
    root: '/repo',
    rel,
    name: rel.split('/').pop() ?? rel,
    kind: 'file',
    tier: 'full',
    external: false,
    preview: false,
  }]
  state.tabs.activeId = 't1'
}

beforeEach(() => {
  available = 1000
  state.tabs.tabs = []
  state.tabs.activeId = null
  state.tabs.activeGroupId = 'primary'
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this.hasAttribute('data-breadcrumb-measure-item')) {
      const text = this.getAttribute('data-measure-text') ?? ''
      return rect(text.length * 10 + 20)
    }
    if (this.hasAttribute('data-breadcrumb-measure-overflow')) return rect(30)
    if (this.hasAttribute('data-breadcrumb-trail')) return rect(available)
    return rect(0)
  })
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(function (this: Element) {
    return this.hasAttribute('data-breadcrumb-trail') ? available : 0
  })
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  })
})

afterEach(() => {
  cleanup()
  delete (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
  startDragging.mockClear()
  useCursorSymbol.getState().clear()
  vi.clearAllMocks()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('folds the middle of a deep path and keeps the file name', () => {
  openFile('src/components/agent/AgentChat.tsx')
  available = 160
  render(<ActiveBreadcrumbs />)

  expect(screen.queryByRole('button', { name: 'src' })).toBeNull()
  expect(screen.getByRole('button', { name: 'AgentChat.tsx' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Show src › components › agent in Explorer' })).toBeTruthy()
})

it('locates the first hidden folder from the overflow marker', () => {
  openFile('src/components/agent/AgentChat.tsx')
  available = 160
  render(<ActiveBreadcrumbs />)

  fireEvent.click(screen.getByRole('button', { name: 'Show src › components › agent in Explorer' }))
  expect(revealInExplorer).toHaveBeenCalledWith('/repo', 'src', true, { center: true })
})

it('closes a directory menu when its crumb folds away', async () => {
  openFile('src/components/agent/AgentChat.tsx')
  render(<ActiveBreadcrumbs />)
  fireEvent.click(screen.getByRole('button', { name: 'src' }))
  expect(screen.getByTestId('breadcrumb-menu-src')).toBeTruthy()

  available = 160
  fireEvent(window, new Event('resize'))

  await waitFor(() => expect(screen.queryByTestId('breadcrumb-menu-src')).toBeNull())
})

const hiddenPathTabs: Array<[string, TestTab | null]> = [
  ['no active tab', null],
  ['chat tab', { id: 't1', root: '/repo', rel: 'src/config.yaml', kind: 'chat' as const }],
  ['untitled tab', { id: 't1', root: '/repo', rel: '', kind: 'untitled' as const }],
  ['external file', { id: 't1', root: '/repo', rel: 'src/config.yaml', kind: 'file' as const, external: true }],
]

it.each(hiddenPathTabs)('hides the path header for %s', (_label, tab) => {
  if (tab) {
    state.tabs.tabs = [tab]
    state.tabs.activeId = 't1'
  }
  const view = render(<ActiveBreadcrumbs />)
  expect(view.container.querySelector('.tide-editor-header')).toBeNull()
})

it('renders a compact path header and starts window drags from its blank space', () => {
  Object.defineProperty(window, '__TAURI_INTERNALS__', { value: {}, configurable: true })
  openFile('src/config.yaml')
  const view = render(<ActiveBreadcrumbs />)
  const header = view.container.querySelector<HTMLElement>('.tide-editor-header')!
  expect(header.classList.contains('h-7')).toBe(true)
  expect(header.querySelector('[data-breadcrumb-trail]')).toBeTruthy()
  fireEvent.mouseDown(header, { button: 0, detail: 1 })
  expect(startDragging).toHaveBeenCalledOnce()
})
