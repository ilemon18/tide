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

const { state, actions } = vi.hoisted(() => ({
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
    jumpToLine: vi.fn(),
  },
}))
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
vi.mock('../i18n', () => {
  const messages: Record<string, string> = {
    'titlebar.goToSymbol': 'Go to {name}',
    'titlebar.showHiddenPath': 'Show {path} in Explorer',
    'titlebar.hiddenSymbols': 'Hidden enclosing symbols: {path}',
  }
  return {
    DEFAULT_LOCALE: 'en',
    DEFAULT_GIT_LOCALE: 'en',
    applyLocale: vi.fn(),
    applyGitLocale: vi.fn(),
    isLocale: (value: unknown) => value === 'en',
    isGitLocale: (value: unknown) => value === 'en',
    useT: () => (key: string, params: Record<string, string | number> = {}) =>
      (messages[key] ?? key).replace(/\{(\w+)\}/g, (_match: string, name: string) => String(params[name] ?? '')),
  }
})
vi.mock('../lib/actions', () => ({ revealInExplorer: vi.fn() }))
vi.mock('./BreadcrumbMenu', () => ({
  BreadcrumbMenu: ({ rel }: { rel: string }) => <div data-testid={`breadcrumb-menu-${rel}`} />,
}))
vi.mock('./SymbolGlyph', () => ({ SymbolGlyph: () => null }))

import { useCursorSymbol } from '../store/cursorSymbol'
import { ActiveBreadcrumbs } from './ActiveBreadcrumbs'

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
  useCursorSymbol.getState().clear()
  vi.clearAllMocks()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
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
