// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const { state, win } = vi.hoisted(() => ({
  state: {
    workspace: {
      roots: [{ id: '/repo', name: 'flash' }],
      activeRootId: '/repo' as string | null,
    },
    tabs: {
      tabs: [] as Array<{ id: string; root: string; rel: string }>,
      activeId: null as string | null,
    },
    settings: {
      sidebarVisible: true,
      agentEnabled: false,
    },
  },
  win: {
    toggleMaximize: vi.fn().mockResolvedValue(undefined),
    setPosition: vi.fn().mockResolvedValue(undefined),
    outerPosition: vi.fn().mockResolvedValue({
      x: 120,
      y: 240,
      toLogical: (scale: number) => ({ x: 120 / scale, y: 240 / scale }),
    }),
    scaleFactor: vi.fn().mockResolvedValue(2),
    onScaleChanged: vi.fn().mockResolvedValue(() => {}),
  },
}))

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => win,
  LogicalPosition: class LogicalPosition {
    constructor(public x: number, public y: number) {}
  },
}))
vi.mock('../store/workspace', () => ({
  IS_PRIMARY_WINDOW: true,
  useWorkspace: (select: (value: typeof state.workspace) => unknown) => select(state.workspace),
}))
vi.mock('../store/tabs', () => ({
  useTabs: Object.assign(
    (select: (value: typeof state.tabs) => unknown) => select(state.tabs),
    { getState: () => ({ openWelcome: vi.fn() }) },
  ),
}))
vi.mock('../store/settings', () => ({
  useSettings: (select: (value: typeof state.settings) => unknown) => select(state.settings),
}))
vi.mock('../store/agent', () => ({
  useAgent: { getState: () => ({ newChat: vi.fn() }) },
}))
vi.mock('../lib/useShortcut', () => ({
  useShortcut: () => '',
  useShortcutTip: (_id: string, fallback: string) => fallback,
}))
vi.mock('../lib/actions', () => ({
  newWindow: vi.fn(),
  revealInExplorer: vi.fn(),
  openProjectDirectory: vi.fn(),
}))
vi.mock('../lib/paths', () => ({ isMac: () => true }))
vi.mock('../i18n', () => {
  const messages: Record<string, string> = {
    'titlebar.projectAria': 'Project {name}',
    'titlebar.agentTip': 'Ask agent ({shortcut})',
    'commands.agent.ask': 'Ask agent',
    'titlebar.newWindowTip': 'New window',
    'titlebar.welcomeTip': 'Welcome',
  }
  return {
    useT: () => (key: string, params: Record<string, string | number> = {}) =>
      (messages[key] ?? key).replace(/\{(\w+)\}/g, (_match: string, name: string) => String(params[name] ?? '')),
  }
})
vi.mock('./UpdateBadge', () => ({ UpdateBadge: () => null }))
vi.mock('./BreadcrumbMenu', () => ({ BreadcrumbMenu: () => null }))
vi.mock('./Icon', () => ({ Icon: ({ name }: { name: string }) => <span data-icon={name} /> }))

import { TitleBar } from './TitleBar'

beforeEach(() => {
  Object.defineProperty(window, '__TAURI_INTERNALS__', { value: {}, configurable: true })
  vi.clearAllMocks()
})
afterEach(() => {
  cleanup()
  delete (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
})

it('replaces the native drag region with pointer-driven chrome on macOS', () => {
  const { container } = render(<TitleBar />)
  const bar = container.querySelector<HTMLElement>('[data-window-drag]')
  expect(bar).toBeTruthy()
  expect(bar?.getAttribute('data-tauri-drag-region')).toBe('false')
  expect(bar?.firstElementChild?.getAttribute('data-tauri-drag-region')).toBe('false')
})

it('keeps double-click-to-maximize on blank title-bar space', () => {
  const { container } = render(<TitleBar />)
  const bar = container.querySelector<HTMLElement>('[data-window-drag]')!
  fireEvent.doubleClick(bar)
  expect(win.toggleMaximize).toHaveBeenCalledTimes(1)
  fireEvent.doubleClick(screen.getByRole('button', { name: 'Welcome' }))
  expect(win.toggleMaximize).toHaveBeenCalledTimes(1)
})
