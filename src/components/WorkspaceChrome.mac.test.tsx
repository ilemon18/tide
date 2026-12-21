// @vitest-environment jsdom
import React from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('../lib/useShortcut', () => ({ useShortcutTip: (_id: string, key: string) => key }))
vi.mock('../lib/paths', () => ({ isMac: () => true }))
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({ isMaximized: vi.fn(), onResized: vi.fn() }),
}))
vi.mock('../lib/actions', () => ({ revealInExplorer: vi.fn(), openProjectDirectory: vi.fn() }))
vi.mock('../i18n', () => ({ useT: () => (key: string) => key }))
vi.mock('./Icon', () => ({ Icon: () => null }))
vi.mock('./ProjectMenu', () => ({ ProjectMenu: () => null }))

import {
  WindowCaptionControls,
  WindowCaptionRow,
  WindowChromeProvider,
  WindowDragArea,
} from './WindowChrome'
import { SidebarToggle } from './SidebarChrome'
import { WorkspaceNavigation } from './WorkspaceChrome'
import capabilities from '../../src-tauri/capabilities/default.json'
import tauriConfig from '../../src-tauri/tauri.conf.json'

beforeEach(() => {
  Object.defineProperty(window, '__TAURI_INTERNALS__', { value: {}, configurable: true })
})

afterEach(() => {
  cleanup()
  delete (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
})

it('uses native macOS controls and a deep drag area inside the shared caption row', () => {
  const { container } = render(<WindowDragArea />)
  const area = container.firstElementChild
  expect(area?.classList.contains('tide-window-drag-area')).toBe(true)
  expect(area?.getAttribute('data-tauri-drag-region')).toBe('deep')
})

it('centers native traffic lights on the primary caption row', () => {
  expect(tauriConfig.app.windows[0].trafficLightPosition).toEqual({ x: 32, y: 23 })
})

it('never mounts DOM caption buttons on macOS', () => {
  const { container } = render(<WindowCaptionControls />)
  expect(container.firstElementChild).toBeNull()
})

it('keeps native dragging permitted without pointer-position control', () => {
  expect(capabilities.permissions).toContain('core:window:allow-start-dragging')
  expect(capabilities.permissions).not.toContain('core:window:allow-set-position')
})

it('moves the macOS toggle into the primary caption row when the navigation card is hidden', () => {
  render(
    <WindowChromeProvider
      slots={{
        leadingOwner: 'primary',
        trailingOwner: null,
        leading: <SidebarToggle expanded={false} onToggle={() => {}} />,
      }}
    >
      <WindowCaptionRow owner="primary">
        <WindowDragArea />
      </WindowCaptionRow>
      <WorkspaceNavigation
        sidebarVisible={false}
        sidebarWidth={220}
        projectBadge={<div data-testid="project-badge" />}
        projectHeader={<div data-testid="project-header" />}
        activityBar={<div data-testid="activity-bar" />}
        sidebar={<div data-testid="sidebar" />}
      />
    </WindowChromeProvider>,
  )

  const nav = document.querySelector('[data-shell-nav]')
  const row = document.querySelector('[data-window-caption-row]')
  const toggle = screen.getByRole('button', { name: 'sidebar.expand' })
  expect(toggle.className).not.toContain('tide-sidebar-toggle-overlay')
  expect(row?.contains(toggle)).toBe(true)
  expect(nav?.contains(toggle)).toBe(false)
  expect(nav?.classList.contains('hidden')).toBe(true)
  expect(nav?.getAttribute('aria-hidden')).toBe('true')
  expect(nav?.getAttribute('data-sidebar-collapsed')).toBe('true')
  expect(nav?.querySelector('.tide-project-bar')).toBeNull()
})

it('keeps a real macOS caption row on a projectless welcome window without a dead sidebar button', () => {
  const view = render(
    <WindowChromeProvider slots={{ leadingOwner: 'primary', trailingOwner: null, leading: null }}>
      <WindowCaptionRow owner="primary">
        <WindowDragArea />
      </WindowCaptionRow>
    </WindowChromeProvider>,
  )
  expect(view.container.querySelector('[data-window-caption-row]')).toBeTruthy()
  expect(view.container.querySelector('.tide-caption-leading')).toBeTruthy()
  expect(screen.queryByRole('button')).toBeNull()
})
