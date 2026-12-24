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
import nativeCaption from '../../src-tauri/src/window_caption.rs?raw'
import main from '../../src-tauri/src/main.rs?raw'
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

it('lets Tide position the native lights before showing either window kind', () => {
  const config = tauriConfig.app.windows[0]
  expect(config).toMatchObject({ titleBarStyle: 'Overlay', visible: false })
  expect(config).not.toHaveProperty('trafficLightPosition')
  expect(main).not.toContain('.traffic_light_position(')
  expect(main.match(/window_caption::show\(/g)).toHaveLength(2)
})

it('matches the native center in points to the shared caption row in CSS pixels', async () => {
  // Vitest stubs stylesheet imports in jsdom, including ?raw.
  const fs = await vi.importActual<{ readFileSync(path: string, encoding: 'utf8'): string }>('node:fs')
  const css = fs.readFileSync('src/styles/index.css', 'utf8')
  const pixels = (token: string) => Number(css.match(new RegExp(token + ': ([0-9]+)px'))?.[1])
  const center = pixels('--shell-inset') + pixels('--shell-caption-height') / 2
  expect(center).toBe(24)
  expect(pixels('--shell-mac-caption-safe-width')).toBe(128)
  expect(nativeCaption).toContain(`const CENTER: f64 = ${center}.0;`)
  expect(nativeCaption).toContain('const LEFT: f64 = 32.0;')
})

it('keeps native dragging permitted without pointer-position control', () => {
  expect(capabilities.permissions).toContain('core:window:allow-start-dragging')
  expect(capabilities.permissions).not.toContain('core:window:allow-set-position')
})
