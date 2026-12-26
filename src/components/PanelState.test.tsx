// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { PanelLoading } from './PanelState'

vi.mock('../i18n', () => ({ useT: () => (key: string) => key }))
vi.mock('./Icon', () => ({ Icon: () => null }))

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it('delays the loading label and cancels it when the panel resolves quickly', () => {
  vi.useFakeTimers()
  const first = render(<PanelLoading />)
  expect(first.queryByRole('status')).toBeNull()
  first.unmount()
  expect(vi.getTimerCount()).toBe(0)
  const next = render(<PanelLoading label="search.searching" />)
  act(() => { vi.runOnlyPendingTimers() })
  expect(next.getByRole('status').textContent).toBe('search.searching')
  next.rerender(<PanelLoading />)
  expect(next.getByRole('status').textContent).toBe('common.loading')
})
