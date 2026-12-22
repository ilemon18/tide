// @vitest-environment jsdom
import React from 'react'
import { cleanup, render } from '@testing-library/react'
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

import { WindowCaptionControls, WindowDragArea } from './WindowChrome'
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
  expect(area?.getAttribute('data-tauri-drag-region')).toBe('deep')
})

it('never mounts DOM caption buttons on macOS', () => {
  const { container } = render(<WindowCaptionControls />)
  expect(container.firstElementChild).toBeNull()
})

it('keeps the native macOS traffic-light inset on the caption-row centerline', () => {
  expect(tauriConfig.app.windows[0].trafficLightPosition).toEqual({ x: 32, y: 22 })
})

it('keeps native dragging permitted without pointer-position control', () => {
  expect(capabilities.permissions).toContain('core:window:allow-start-dragging')
  expect(capabilities.permissions).not.toContain('core:window:allow-set-position')
})
