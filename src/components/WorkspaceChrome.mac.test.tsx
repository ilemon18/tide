// @vitest-environment jsdom
import React from 'react'
import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('../lib/paths', () => ({ isMac: () => true }))
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({ isMaximized: vi.fn(), onResized: vi.fn() }),
}))
vi.mock('../lib/actions', () => ({ revealInExplorer: vi.fn(), openProjectDirectory: vi.fn() }))
vi.mock('../i18n', () => ({ useT: () => (key: string) => key }))
vi.mock('./Icon', () => ({ Icon: () => null }))
vi.mock('./ProjectMenu', () => ({ ProjectMenu: () => null }))

import { WindowCaptionControls, WindowDragStrip } from './WorkspaceChrome'
import capabilities from '../../src-tauri/capabilities/default.json'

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

it('never mounts DOM caption buttons on macOS', () => {
  const { container } = render(<WindowCaptionControls />)
  expect(container.firstElementChild).toBeNull()
})

it('keeps native dragging permitted without pointer-position control', () => {
  expect(capabilities.permissions).toContain('core:window:allow-start-dragging')
  expect(capabilities.permissions).not.toContain('core:window:allow-set-position')
})
