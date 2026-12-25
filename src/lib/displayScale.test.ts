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
  root.style.removeProperty('--dpr')
  root.style.removeProperty('--hairline')
  root.style.removeProperty('--splitter-line-offset')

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
    expect(displayMetrics(1)).toEqual({ dpr: 1, hairline: 1, splitterLineOffset: 1 })
    expect(displayMetrics(1.25)).toEqual({ dpr: 1.25, hairline: 0.8, splitterLineOffset: 1.6 })
    expect(displayMetrics(1.5)).toEqual({ dpr: 1.5, hairline: 0.6667, splitterLineOffset: 1.3333 })
    expect(displayMetrics(2)).toEqual({ dpr: 2, hairline: 1, splitterLineOffset: 1.5 })
  })

  it('falls back to 1x for invalid scale factors', async () => {
    const { displayMetrics } = await import('./displayScale')
    expect(displayMetrics(0).dpr).toBe(1)
    expect(displayMetrics(Number.NaN).dpr).toBe(1)
  })
})

describe('watchDisplayScale', () => {
  it('writes physical-pixel tokens before paint without altering typography', async () => {
    const { watchDisplayScale } = await import('./displayScale')
    watchDisplayScale()
    await Promise.resolve()
    const root = document.documentElement
    expect(root.style.getPropertyValue('--dpr')).toBe('1.25')
    expect(root.style.getPropertyValue('--hairline')).toBe('0.8px')
    expect(root.style.getPropertyValue('--splitter-line-offset')).toBe('1.6px')
    expect(root.getAttribute('style')).not.toMatch(/weight/i)
  })

  it('updates physical-pixel tokens when the window crosses displays', async () => {
    const { watchDisplayScale } = await import('./displayScale')
    watchDisplayScale()
    await Promise.resolve()
    expect(scaleHandler).toBeDefined()

    scaleHandler!({ payload: { scaleFactor: 2 } })
    expect(document.documentElement.style.getPropertyValue('--dpr')).toBe('2')
    expect(document.documentElement.style.getPropertyValue('--hairline')).toBe('1px')
    expect(document.documentElement.style.getPropertyValue('--splitter-line-offset')).toBe('1.5px')

    scaleHandler!({ payload: { scaleFactor: 1.25 } })
    expect(document.documentElement.style.getPropertyValue('--dpr')).toBe('1.25')
    expect(document.documentElement.style.getPropertyValue('--hairline')).toBe('0.8px')
    expect(document.documentElement.style.getPropertyValue('--splitter-line-offset')).toBe('1.6px')
    expect(document.documentElement.getAttribute('style')).not.toMatch(/weight/i)
  })
})

it('keeps the latest display event when the startup scale arrives late', async () => {
  const { watchDisplayScale } = await import('./displayScale')
  watchDisplayScale()
  scaleHandler!({ payload: { scaleFactor: 1.75 } })
  await Promise.resolve()
  expect(document.documentElement.style.getPropertyValue('--dpr')).toBe('1.75')
})

it('rearms the media query after moves between fractional scales', async () => {
  const probes: string[] = []
  let change: () => void = () => {}
  vi.stubGlobal('matchMedia', (query: string) => {
    probes.push(query)
    return { addEventListener: (_: string, callback: () => void) => { change = callback } }
  })
  const { watchDisplayScale } = await import('./displayScale')
  watchDisplayScale()
  for (const value of [1.5, 1.75]) {
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value })
    change()
  }
  expect(probes).toEqual(['(resolution: 1.25dppx)', '(resolution: 1.5dppx)', '(resolution: 1.75dppx)'])
  expect(document.documentElement.style.getPropertyValue('--hairline')).toBe('0.5714px')
})
