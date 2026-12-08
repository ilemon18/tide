import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { HOVER_SYMBOL_CLEAR_DELAY, useHoverSymbol, type HoverSymbol } from './hoverSymbol'

const hover = (name: string, line = 1): HoverSymbol => ({
  tabId: 't1',
  groupId: 'primary',
  path: [{ id: `function:${name}`, name, kind: 'function', line, column: 1 }],
})

beforeEach(() => {
  vi.useFakeTimers()
  useHoverSymbol.getState().clear()
})

afterEach(() => {
  useHoverSymbol.getState().clear()
  vi.clearAllTimers()
  vi.useRealTimers()
})

it('cancels a pending clear when a new symbol is shown', () => {
  useHoverSymbol.getState().show(hover('first'))
  useHoverSymbol.getState().scheduleClear()
  useHoverSymbol.getState().show(hover('second'))

  vi.advanceTimersByTime(HOVER_SYMBOL_CLEAR_DELAY)

  expect(useHoverSymbol.getState().hover?.path[0].name).toBe('second')
})

it('clears after the delay', () => {
  useHoverSymbol.getState().show(hover('first'))
  useHoverSymbol.getState().scheduleClear()

  vi.advanceTimersByTime(HOVER_SYMBOL_CLEAR_DELAY - 1)
  expect(useHoverSymbol.getState().hover?.path[0].name).toBe('first')

  vi.advanceTimersByTime(1)
  expect(useHoverSymbol.getState().hover).toBeNull()
})

it('keeps the path when the pointer enters the title-bar crumbs', () => {
  useHoverSymbol.getState().show(hover('first'))
  useHoverSymbol.getState().scheduleClear()
  useHoverSymbol.getState().keep()

  vi.advanceTimersByTime(HOVER_SYMBOL_CLEAR_DELAY)

  expect(useHoverSymbol.getState().hover?.path[0].name).toBe('first')
})

it('clears immediately on tab/pane change or crumb click', () => {
  useHoverSymbol.getState().show(hover('first'))
  useHoverSymbol.getState().clear()
  expect(useHoverSymbol.getState().hover).toBeNull()
})

it('does not notify subscribers when the same path is shown again', () => {
  const listener = vi.fn()
  const unsubscribe = useHoverSymbol.subscribe(listener)
  useHoverSymbol.getState().show(hover('first'))
  listener.mockClear()

  useHoverSymbol.getState().show(hover('first'))

  expect(listener).not.toHaveBeenCalled()
  unsubscribe()
})
