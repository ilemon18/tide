// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { doubleShift } from './doubleShift'

it('requires two isolated Shift taps and releases its listeners', () => {
  const open = vi.fn()
  const stop = doubleShift(open)
  const tap = (chord = false) => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift' }))
    if (chord) window.dispatchEvent(new KeyboardEvent('keydown', { key: 'A', shiftKey: true }))
    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Shift' }))
  }
  try {
    tap()
    tap(true)
    tap()
    window.dispatchEvent(new Event('blur'))
    tap()
    expect(open).not.toHaveBeenCalled()
    tap()
    expect(open).toHaveBeenCalledOnce()
  } finally {
    stop()
  }
  tap()
  tap()
  expect(open).toHaveBeenCalledOnce()
})
