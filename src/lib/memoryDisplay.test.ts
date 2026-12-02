// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { MEMORY_REFRESH_INTERVAL_MS, memoryMegabytes, watchForegroundMemory } from './memoryDisplay'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

it('samples immediately and every 30 seconds only while the window is foreground', () => {
  const focused = vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  const visible = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  const sample = vi.fn()
  const stop = watchForegroundMemory(sample)

  expect(MEMORY_REFRESH_INTERVAL_MS).toBe(30_000)
  expect(sample).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(MEMORY_REFRESH_INTERVAL_MS)
  expect(sample).toHaveBeenCalledTimes(2)

  focused.mockReturnValue(false)
  window.dispatchEvent(new Event('blur'))
  vi.advanceTimersByTime(MEMORY_REFRESH_INTERVAL_MS * 2)
  expect(sample).toHaveBeenCalledTimes(2)

  focused.mockReturnValue(true)
  window.dispatchEvent(new Event('focus'))
  expect(sample).toHaveBeenCalledTimes(3)

  visible.mockReturnValue('hidden')
  document.dispatchEvent(new Event('visibilitychange'))
  vi.advanceTimersByTime(MEMORY_REFRESH_INTERVAL_MS)
  expect(sample).toHaveBeenCalledTimes(3)

  visible.mockReturnValue('visible')
  document.dispatchEvent(new Event('visibilitychange'))
  expect(sample).toHaveBeenCalledTimes(4)

  stop()
  vi.advanceTimersByTime(MEMORY_REFRESH_INTERVAL_MS)
  expect(sample).toHaveBeenCalledTimes(4)
})

it('rounds process memory to whole megabytes', () => {
  expect(memoryMegabytes(1024 * 1024 * 3.4)).toBe(3)
  expect(memoryMegabytes(1024 * 1024 * 3.6)).toBe(4)
})
