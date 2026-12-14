import { beforeEach, expect, it, vi } from 'vitest'
import { useCursorSymbol, type CursorSymbol } from './cursorSymbol'

const path = (name: string, line = 1): CursorSymbol => ({
  tabId: 't1',
  path: [{ id: `function:${name}`, name, kind: 'function', line, column: 1 }],
})

beforeEach(() => {
  useCursorSymbol.getState().clear()
})

it('keeps each pane on its own symbol path', () => {
  useCursorSymbol.getState().set('primary', path('first'))
  useCursorSymbol.getState().set('secondary', path('second'))

  expect(useCursorSymbol.getState().byGroup.primary?.path[0].name).toBe('first')
  expect(useCursorSymbol.getState().byGroup.secondary?.path[0].name).toBe('second')
})

it('clears one pane without touching the other', () => {
  useCursorSymbol.getState().set('primary', path('first'))
  useCursorSymbol.getState().set('secondary', path('second'))

  useCursorSymbol.getState().clear('primary')

  expect(useCursorSymbol.getState().byGroup.primary).toBeUndefined()
  expect(useCursorSymbol.getState().byGroup.secondary?.path[0].name).toBe('second')
})

it('does not clear a newer tab that reused the same pane', () => {
  useCursorSymbol.getState().set('primary', path('newer'))

  useCursorSymbol.getState().clear('primary', 't0')

  expect(useCursorSymbol.getState().byGroup.primary?.path[0].name).toBe('newer')
})

it('does not notify subscribers when the same path is published again', () => {
  const listener = vi.fn()
  const unsubscribe = useCursorSymbol.subscribe(listener)
  useCursorSymbol.getState().set('primary', path('first'))
  listener.mockClear()

  useCursorSymbol.getState().set('primary', path('first'))

  expect(listener).not.toHaveBeenCalled()
  unsubscribe()
})
