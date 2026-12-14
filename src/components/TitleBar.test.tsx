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
      activeGroupId: 'primary' as string,
    },
    settings: {
      sidebarVisible: true,
      agentEnabled: false,
    },
  },
  actions: {
    revealInExplorer: vi.fn(),
    openProjectDirectory: vi.fn(),
    newWindow: vi.fn(),
    openWelcome: vi.fn(),
    jumpToLine: vi.fn(),
    newChat: vi.fn(),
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

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({ label: 'main' }),
  LogicalPosition: class LogicalPosition {
    constructor(public x: number, public y: number) {}
  },
}))
vi.mock('../store/workspace', () => ({
  IS_PRIMARY_WINDOW: true,
  useWorkspace: Object.assign((select: (value: typeof state.workspace) => unknown) => select(state.workspace), {
    subscribe: vi.fn(() => () => {}),
  }),
}))
vi.mock('../store/tabs', () => ({
  useTabs: Object.assign(
    (select: (value: typeof state.tabs) => unknown) => select(state.tabs),
    {
      getState: () => ({
        openWelcome: actions.openWelcome,
        jumpToLine: actions.jumpToLine,
      }),
    },
  ),
}))
vi.mock('../store/settings', () => ({
  useSettings: (select: (value: typeof state.settings) => unknown) => select(state.settings),
}))
vi.mock('../store/agent', () => ({
  useAgent: { getState: () => ({ newChat: actions.newChat }) },
}))
vi.mock('../lib/useShortcut', () => ({
  useShortcut: () => '',
  useShortcutTip: (_id: string, fallback: string) => fallback,
}))
vi.mock('../lib/actions', () => ({
  newWindow: actions.newWindow,
  revealInExplorer: actions.revealInExplorer,
  openProjectDirectory: actions.openProjectDirectory,
}))
vi.mock('../lib/paths', () => ({ isMac: () => false }))
vi.mock('../i18n', () => {
  const messages: Record<string, string> = {
    'titlebar.projectAria': 'Project {name}',
    'titlebar.agentTip': 'Ask agent ({shortcut})',
    'commands.agent.ask': 'Ask agent',
    'titlebar.newWindowTip': 'New window',
    'titlebar.welcomeTip': 'Welcome',
    'titlebar.goToSymbol': 'Go to {name}',
    'titlebar.showHiddenPath': 'Show {path} in Explorer',
    'titlebar.hiddenSymbols': 'Hidden enclosing symbols: {path}',
  }
  return {
    useT: () => (key: string, params: Record<string, string | number> = {}) =>
      (messages[key] ?? key).replace(/\{(\w+)\}/g, (_match: string, name: string) => String(params[name] ?? '')),
  }
})
vi.mock('./UpdateBadge', () => ({ UpdateBadge: () => null }))
vi.mock('./BreadcrumbMenu', () => ({
  BreadcrumbMenu: ({ rel }: { rel: string }) => <div data-testid={`breadcrumb-menu-${rel}`} />,
}))
vi.mock('./Icon', () => ({ Icon: ({ name }: { name: string }) => <span data-icon={name} /> }))

import { useCursorSymbol } from '../store/cursorSymbol'
import { revealInExplorer } from '../lib/actions'
import { TitleBar } from './TitleBar'

function openFile(rel: string) {
  state.tabs.tabs = [
    {
      id: 't1',
      root: '/repo',
      rel,
      name: rel.split('/').pop() ?? rel,
      kind: 'file',
      tier: 'full',
      external: false,
      preview: false,
    },
  ]
  state.tabs.activeId = 't1'
}

beforeEach(() => {
  available = 1000
  state.tabs.tabs = []
  state.tabs.activeId = null
  state.tabs.activeGroupId = 'primary'
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: Element,
  ) {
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
  vi.clearAllMocks()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('keeps the project badge accessible without a hover tooltip', () => {
  render(<TitleBar />)

  const badge = screen.getByRole('button', { name: 'Project flash' })
  expect(badge.textContent).toBe('FL')
  expect(badge.hasAttribute('data-tip')).toBe(false)
  expect(badge.getAttribute('aria-label')).toBe('Project flash')

  fireEvent.click(badge)
  expect(revealInExplorer).toHaveBeenCalledWith('/repo', '', true)
})

it('opens the project directory on double-click without repeating the root reveal', () => {
  render(<TitleBar />)
  const badge = screen.getByRole('button', { name: 'Project flash' })
  fireEvent.click(badge, { detail: 1 })
  fireEvent.click(badge, { detail: 2 })
  fireEvent.doubleClick(badge)
  expect(actions.revealInExplorer).toHaveBeenCalledTimes(1)
  expect(actions.openProjectDirectory).toHaveBeenCalledExactlyOnceWith('/repo')
})

it('folds the middle of a deep path and keeps the file name', () => {
  openFile('src/components/agent/AgentChat.tsx')
  available = 160
  render(<TitleBar />)

  expect(screen.queryByRole('button', { name: 'src' })).toBeNull()
  expect(screen.getByRole('button', { name: 'AgentChat.tsx' })).toBeTruthy()
  expect(
    screen.getByRole('button', { name: 'Show src › components › agent in Explorer' }),
  ).toBeTruthy()
})

it('locates the first hidden folder from the overflow marker', () => {
  openFile('src/components/agent/AgentChat.tsx')
  available = 160
  render(<TitleBar />)

  fireEvent.click(
    screen.getByRole('button', { name: 'Show src › components › agent in Explorer' }),
  )

  expect(revealInExplorer).toHaveBeenCalledWith('/repo', 'src', true, { center: true })
})

it('closes a sibling menu when its breadcrumb folds away', async () => {
  openFile('src/components/agent/AgentChat.tsx')
  render(<TitleBar />)
  fireEvent.click(screen.getByRole('button', { name: 'src' }))
  expect(screen.getByTestId('breadcrumb-menu-src')).toBeTruthy()

  available = 160
  fireEvent(window, new Event('resize'))

  await waitFor(() => expect(screen.queryByTestId('breadcrumb-menu-src')).toBeNull())
})
