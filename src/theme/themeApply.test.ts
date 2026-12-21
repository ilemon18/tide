// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const setTheme = vi.fn().mockResolvedValue(undefined)
const listeners: ((e: { matches: boolean }) => void)[] = []
let prefersDark = false

// `apply.ts` reads matchMedia at import time, so the stub must exist before the module is loaded
function stubMatchMedia() {
  vi.stubGlobal('matchMedia', () => ({
    get matches() {
      return prefersDark
    },
    addEventListener: (_: string, handler: (e: { matches: boolean }) => void) => listeners.push(handler),
    removeEventListener: (_: string, handler: (e: { matches: boolean }) => void) => {
      const index = listeners.indexOf(handler)
      if (index >= 0) listeners.splice(index, 1)
    },
  }))
}

stubMatchMedia()

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({ setTheme }),
}))

const { applyTheme, watchSystemTheme } = await import('./apply')

beforeEach(() => {
  vi.clearAllMocks()
  stubMatchMedia()
  listeners.length = 0
  prefersDark = false
  document.documentElement.removeAttribute('data-theme')
  document.documentElement.removeAttribute('data-scheme')
})

afterEach(() => {
  listeners.length = 0
})

describe('applyTheme', () => {
  it('paints the slot chosen by the mode and records the colour scheme for dark: variants', () => {
    const light = applyTheme({ mode: 'light', light: 'github-light', dark: 'nord' })
    expect(light.id).toBe('github-light')
    expect(document.documentElement.dataset.theme).toBe('github-light')
    expect(document.documentElement.dataset.scheme).toBe('light')
    expect(setTheme).toHaveBeenLastCalledWith('light')

    const dark = applyTheme({ mode: 'dark', light: 'github-light', dark: 'nord' })
    expect(dark.id).toBe('nord')
    expect(document.documentElement.dataset.theme).toBe('nord')
    expect(document.documentElement.dataset.scheme).toBe('dark')
    expect(setTheme).toHaveBeenLastCalledWith('dark')
  })

  it('hands the native window appearance back to the OS in system mode', () => {
    applyTheme({ mode: 'system', light: 'tide', dark: 'dark-modern' })
    // null tells the native window to follow the OS instead of pinning a side
    expect(setTheme).toHaveBeenLastCalledWith(null)
  })

  it('paints the shared neutral surface tokens while keeping a theme accent selection', () => {
    applyTheme({ mode: 'light', light: 'github-light', dark: 'nord' })
    const root = document.documentElement
    expect(root.style.getPropertyValue('--c-panel')).toBe('#fafaf8')
    expect(root.style.getPropertyValue('--c-panel-alt')).toBe('#f2f2f0')
    expect(root.style.getPropertyValue('--c-active')).toBe('#ebebe8')
    expect(root.style.getPropertyValue('--c-selection')).toBe('#add6ff')
    expect(root.style.getPropertyValue('--c-hover-soft'))
      .toBe('color-mix(in srgb, #2c2c2a 4%, transparent)')
    expect(root.style.getPropertyValue('--c-row-hover-solid')).toBe('#f2f2f0')
    expect(root.style.getPropertyValue('--c-row-hover-on-bg')).toBe('#f2f2f0')
    expect(root.style.getPropertyValue('--c-row-selected')).toBe('#eeeeec')
    expect(root.style.getPropertyValue('--c-row-selected-inactive')).toBe('#eeeeec')
    expect(root.style.getPropertyValue('--c-shell-canvas')).toBe('#f2f2f0')
    expect(root.style.getPropertyValue('--c-checker')).toBe('#f2f2f0')
  })
})

describe('watchSystemTheme', () => {
  it('repaints the system side when the OS changes while following it', () => {
    const stop = watchSystemTheme(() => ({ mode: 'system', light: 'tide', dark: 'dracula' }), vi.fn())
    prefersDark = true
    for (const handler of [...listeners]) handler({ matches: true })
    expect(document.documentElement.dataset.theme).toBe('dracula')
    stop()
  })

  it('ignores OS changes while a side is pinned', () => {
    const onChange = vi.fn()
    const stop = watchSystemTheme(() => ({ mode: 'light', light: 'tide', dark: 'dracula' }), onChange)
    prefersDark = true
    for (const handler of [...listeners]) handler({ matches: true })
    expect(document.documentElement.dataset.theme).not.toBe('dracula')
    expect(onChange).not.toHaveBeenCalled()
    stop()
  })

  it('notifies subscribers only while the selection follows the system, and unsubscribes', () => {
    let mode: 'system' | 'light' | 'dark' = 'system'
    const onChange = vi.fn()
    const stop = watchSystemTheme(() => ({ mode, light: 'tide', dark: 'dracula' }), onChange)

    prefersDark = true
    for (const handler of [...listeners]) handler({ matches: true })
    expect(onChange).toHaveBeenCalledTimes(1)

    mode = 'light'
    for (const handler of [...listeners]) handler({ matches: true })
    expect(onChange).toHaveBeenCalledTimes(1)

    stop()
    expect(listeners).toHaveLength(0)
  })
})
