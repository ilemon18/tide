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

import { WindowCaptionControls, WindowDragStrip, WorkspaceNavigation } from './WorkspaceChrome'
import capabilities from '../../src-tauri/capabilities/default.json'
import tauriConfig from '../../src-tauri/tauri.conf.json'

beforeEach(() => {
  Object.defineProperty(window, '__TAURI_INTERNALS__', { value: {}, configurable: true })
})

afterEach(() => {
  cleanup()
  delete (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
})

it('uses native macOS controls and a deep drag strip inside the navigation card', () => {
  const { container } = render(<WindowDragStrip />)
  const strip = container.firstElementChild
  expect(strip?.classList.contains('tide-window-drag-strip')).toBe(true)
  expect(strip?.getAttribute('data-tauri-drag-region')).toBe('deep')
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

it('keeps the macOS toggle outside the hidden navigation card and its drag surface', () => {
  render(
    <WorkspaceNavigation
      sidebarVisible={false}
      sidebarWidth={220}
      onToggleSidebar={() => {}}
      projectHeader={<div data-testid="project-header" />}
      activityBar={<div data-testid="activity-bar" />}
      sidebar={<div data-testid="sidebar" />}
    />,
  )

  const nav = document.querySelector('[data-shell-nav]')
  const strip = nav?.querySelector('[data-window-drag-strip]')
  const toggle = screen.getByRole('button', { name: 'sidebar.expand' })
  expect(toggle.className).toContain('tide-sidebar-toggle-overlay')
  expect(nav?.contains(toggle)).toBe(false)
  expect(strip?.contains(toggle)).toBe(false)
  expect(nav?.classList.contains('hidden')).toBe(true)
  expect(nav?.getAttribute('aria-hidden')).toBe('true')
  expect(nav?.getAttribute('data-sidebar-collapsed')).toBe('true')
  expect(nav?.querySelector('.tide-project-bar')).toBeNull()
})
