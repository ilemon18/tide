// @vitest-environment jsdom
import React from 'react'
import { cleanup, render } from '@testing-library/react'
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
      activeGroupId: 'primary' as string,
    },
    settings: {
      sidebarVisible: true,
      agentEnabled: false,
    },
  },
  win: {
    toggleMaximize: vi.fn().mockResolvedValue(undefined),
  },
}))

const rect = (width: number, left = 0): DOMRect =>
  ({
    x: left,
    y: 0,
    width,
    height: 35,
    top: 0,
    left,
    right: left + width,
    bottom: 35,
    toJSON: () => ({}),
  }) as DOMRect

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => win,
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
    { getState: () => ({ openWelcome: vi.fn(), jumpToLine: vi.fn() }) },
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
vi.mock('./BreadcrumbMenu', () => ({ BreadcrumbMenu: () => null }))
vi.mock('./Icon', () => ({ Icon: ({ name }: { name: string }) => <span data-icon={name} /> }))

import {
  TITLE_BAR_MIN_CONTENT_WIDTH,
  TITLE_BAR_SAFETY_MARGIN,
  TitleBar,
} from './TitleBar'
import capabilities from '../../src-tauri/capabilities/default.json'

beforeEach(() => {
  Object.defineProperty(window, '__TAURI_INTERNALS__', { value: {}, configurable: true })
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: Element,
  ) {
    if (this.classList.contains('tide-chrome')) return rect(600)
    if (this.hasAttribute('data-explorer-project-label')) return rect(400, 500)
    if (this.hasAttribute('data-titlebar-actions')) return rect(200)
    return rect(0)
  })
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(() => 0)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  vi.clearAllMocks()
})
afterEach(() => {
  cleanup()
  document.querySelectorAll('[data-explorer-project-label]').forEach((node) => node.remove())
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  delete (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
})

it('uses a deep native drag region and keeps the action cluster out of it', () => {
  const { container } = render(<TitleBar />)
  const bar = container.querySelector<HTMLElement>('.tide-chrome')
  expect(bar).toBeTruthy()
  expect(bar?.getAttribute('data-tauri-drag-region')).toBe('deep')
  expect(bar?.firstElementChild?.hasAttribute('data-tauri-drag-region')).toBe(false)
  expect(container.querySelector('[data-tauri-drag-region="false"]')).toBeTruthy()
})

it('keeps native dragging permitted and drops the pointer-position grant', () => {
  expect(capabilities.permissions).toContain('core:window:allow-start-dragging')
  expect(capabilities.permissions).not.toContain('core:window:allow-set-position')
})

it('limits the project inset so an over-wide sidebar leaves a readable trail', () => {
  const label = document.createElement('span')
  label.setAttribute('data-explorer-project-label', '')
  document.body.appendChild(label)

  const { container } = render(<TitleBar />)
  const bar = container.querySelector<HTMLElement>('.tide-chrome')
  const expected = Math.max(
    72,
    600 - 200 - TITLE_BAR_MIN_CONTENT_WIDTH - TITLE_BAR_SAFETY_MARGIN,
  )

  expect(bar?.style.paddingLeft).toBe(`${expected}px`)
  label.remove()
})
