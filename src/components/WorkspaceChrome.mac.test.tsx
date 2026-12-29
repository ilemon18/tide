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

import { resolveWindowChromeOwners, WindowCaptionControls, WindowCaptionRow, WindowChromeProvider, WindowDragArea } from './WindowChrome'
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

it('extends the draggable activity rail only into a visible navigation caption', () => {
  const layout = (sidebarVisible: boolean) => {
    const { leadingOwner: owner } = resolveWindowChromeOwners({
      windows: false, showNavigation: true, sidebarVisible, terminalHost: false, historyOpen: false, splitOrientation: null,
    })
    return (
      <WindowChromeProvider slots={{ leadingOwner: owner, trailingOwner: null, leading: <button>Sidebar</button> }}>
        <WindowCaptionRow owner={owner} />
      </WindowChromeProvider>
    )
  }
  const { container, rerender } = render(layout(true))
  const rail = container.querySelector('.tide-caption-leading .tide-project-rail')
  expect(rail?.getAttribute('data-tauri-drag-region')).toBe('deep')
  expect(rail?.contains(container.querySelector('button'))).toBe(false)
  rerender(layout(false))
  expect(container.querySelector('.tide-project-rail')).toBeNull()
})

it('keeps the badge interactive without blocking the surrounding drag area', async () => {
  const fs = await vi.importActual<{ readFileSync(path: string, encoding: 'utf8'): string }>('node:fs')
  const css = fs.readFileSync('src/styles/index.css', 'utf8')
  const macRule = (selector: string) =>
    css.split(`.tide-shell[data-platform='mac'] ${selector} {`)[1]?.split('}')[0]
  const badge = macRule('.tide-project-bar > .tide-project-rail')
  expect(badge).toContain('pointer-events: none')
  expect(macRule('.tide-project-rail > button')).toContain('pointer-events: auto')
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
  expect(nativeCaption).toContain(`const CENTER: f64 = ${center}.0;`)
  const left = Number(nativeCaption.match(/const LEFT: f64 = ([\d.]+);/)?.[1])
  const mac = css.split(".tide-shell[data-platform='mac'] {")[1].split('}')[0]
  const navInset = Number(mac.match(/--shell-nav-inset: (\d+)px/)?.[1])
  const projectLeft = pixels('--shell-inset') + pixels('--shell-rail-width') + navInset
  expect(nativeCaption).toContain(`const NAV_LEFT: f64 = ${projectLeft}.0;`)
  expect(pixels('--shell-mac-nav-shift')).toBe(projectLeft - left)
  expect(css).toContain('calc(var(--shell-mac-caption-safe-width) + var(--shell-mac-nav-shift))')
})

it('keeps native dragging permitted without pointer-position control', () => {
  expect(capabilities.permissions).toContain('core:window:allow-start-dragging')
  expect(capabilities.permissions).not.toContain('core:window:allow-set-position')
})
