// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const tauri = vi.hoisted(() => ({
  scaleFactor: vi.fn<() => Promise<number>>(),
  onScaleChanged: vi.fn(),
}))

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({ scaleFactor: tauri.scaleFactor, onScaleChanged: tauri.onScaleChanged }),
}))

let scaleHandler: ((event: { payload: { scaleFactor: number } }) => void) | undefined

beforeEach(() => {
  vi.resetModules()
  scaleHandler = undefined
  const root = document.documentElement
  root.removeAttribute('data-low-dpi')
  root.style.removeProperty('--dpr')
  root.style.removeProperty('--hairline')
  root.style.removeProperty('--splitter-line-offset')
  root.style.removeProperty('--ui-low-dpi-weight-boost')
  root.style.removeProperty('--code-low-dpi-weight-boost')

  Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 1.25 })
  tauri.scaleFactor.mockReset().mockResolvedValue(1.25)
  tauri.onScaleChanged.mockReset().mockImplementation((handler) => {
    scaleHandler = handler
    return Promise.resolve(() => {})
  })
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('displayMetrics', () => {
  it('uses one device pixel for hairlines at fractional scales and a crisp 1 CSS px on integer scales', async () => {
    const { displayMetrics } = await import('./displayScale')
    expect(displayMetrics(1)).toEqual({ dpr: 1, low: true, hairline: 1, splitterLineOffset: 1 })
    expect(displayMetrics(1.25)).toEqual({ dpr: 1.25, low: true, hairline: 0.8, splitterLineOffset: 1.6 })
    expect(displayMetrics(1.5)).toEqual({ dpr: 1.5, low: false, hairline: 0.6667, splitterLineOffset: 1.3333 })
    expect(displayMetrics(2)).toEqual({ dpr: 2, low: false, hairline: 1, splitterLineOffset: 1.5 })
  })

  it('falls back to 1x for invalid scale factors', async () => {
    const { displayMetrics } = await import('./displayScale')
    expect(displayMetrics(0).dpr).toBe(1)
    expect(displayMetrics(Number.NaN).dpr).toBe(1)
  })
})

describe('watchDisplayScale', () => {
  it('writes low-DPI state and physical-pixel tokens to the root before paint', async () => {
    const { watchDisplayScale } = await import('./displayScale')
    watchDisplayScale()
    await Promise.resolve()
    const root = document.documentElement
    expect(root.dataset.lowDpi).toBe('true')
    expect(root.style.getPropertyValue('--dpr')).toBe('1.25')
    expect(root.style.getPropertyValue('--hairline')).toBe('0.8px')
    expect(root.style.getPropertyValue('--splitter-line-offset')).toBe('1.6px')
    expect(root.style.getPropertyValue('--ui-low-dpi-weight-boost')).toBe('50')
    expect(root.style.getPropertyValue('--code-low-dpi-weight-boost')).toBe('40')
  })

  it('updates tokens and notifies subscribers when the window crosses displays', async () => {
    const { watchDisplayScale, onLowDpiChange } = await import('./displayScale')
    watchDisplayScale()
    await Promise.resolve()
    const seen: boolean[] = []
    const stop = onLowDpiChange((low) => seen.push(low))
    expect(scaleHandler).toBeDefined()

    scaleHandler!({ payload: { scaleFactor: 2 } })
    expect(document.documentElement.dataset.lowDpi).toBe('false')
    expect(document.documentElement.style.getPropertyValue('--hairline')).toBe('1px')
    expect(document.documentElement.style.getPropertyValue('--splitter-line-offset')).toBe('1.5px')
    expect(document.documentElement.style.getPropertyValue('--ui-low-dpi-weight-boost')).toBe('0')
    expect(document.documentElement.style.getPropertyValue('--code-low-dpi-weight-boost')).toBe('0')

    scaleHandler!({ payload: { scaleFactor: 1.25 } })
    expect(document.documentElement.dataset.lowDpi).toBe('true')
    expect(seen).toEqual([false, true])
    stop()
  })
})
