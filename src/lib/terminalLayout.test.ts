import { expect, it, vi } from 'vitest'
import { createTerminalFitCache, createTerminalFitScheduler, dragTerminalHeight, terminalAvailableHeight } from './terminalLayout'

it('maximizes at the region top without overwriting the restore height', () => {
  expect(dragTerminalHeight(240, false, -500, 700)).toEqual({ maximized: true, height: 240 })
})
it('drags down continuously from the actual region height after a resize', () => {
  expect(dragTerminalHeight(240, true, 40, 700)).toEqual({ maximized: false, height: 660 })
  expect(dragTerminalHeight(240, true, 40, 500)).toEqual({ maximized: false, height: 460 })
})
it('keeps a minimum height and clamps display geometry without changing saved preferences', () => {
  expect(dragTerminalHeight(240, false, 1000, 700)).toEqual({ maximized: false, height: 120 })
  expect(terminalAvailableHeight(600)).toBe(592)
  expect(terminalAvailableHeight(90)).toBe(120)
})

it('coalesces terminal geometry requests and waits for a visible, measurable host without polling', () => {
  let visible = false, ready = false
  const fit = vi.fn()
  const frames = vi.fn((_callback: FrameRequestCallback) => 1)
  const cancel = vi.fn()
  vi.stubGlobal('requestAnimationFrame', frames)
  vi.stubGlobal('cancelAnimationFrame', cancel)
  try {
    const layout = createTerminalFitScheduler(() => visible, () => ready, fit)
    layout.request('resize')
    expect(frames).not.toHaveBeenCalled()
    visible = true
    layout.request('restore')
    layout.request('activate')
    layout.request('repaint')
    frames.mock.calls[0][0](0)
    expect(frames).toHaveBeenCalledTimes(1)
    expect(fit).not.toHaveBeenCalled()
    ready = true
    layout.request('resize')
    frames.mock.calls[1][0](16)
    expect(fit).toHaveBeenCalledWith('activate')
    layout.request('restore')
    visible = false
    frames.mock.calls[2][0](32)
    expect(fit).toHaveBeenCalledTimes(1)
    visible = true
    layout.request('resize')
    frames.mock.calls[3][0](48)
    expect(fit).toHaveBeenLastCalledWith('resize')
    layout.request('activate')
    layout.cancel()
    expect(cancel).toHaveBeenCalledWith(1)
  } finally {
    vi.unstubAllGlobals()
  }
})

it('reuses valid grids until geometry, display scale or font metrics change', () => {
  const fit = vi.fn()
  const grid = createTerminalFitCache(fit)
  grid.measure(800, 240, 1)
  grid.measure(0, 0, 1)
  grid.measure(800, 240, 1)
  expect(fit).toHaveBeenCalledOnce()
  grid.measure(810, 240, 1)
  grid.measure(810, 240, 2)
  grid.invalidate()
  grid.measure(810, 240, 2)
  expect(fit).toHaveBeenCalledTimes(4)
})
