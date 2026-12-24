// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

vi.mock('../i18n', () => ({ useT: () => (key: string) => key }))

import { useUi } from '../store/ui'
import { Toasts } from './Toasts'

afterEach(() => {
  cleanup()
  useUi.setState({ toasts: [] })
})

it('lets each message be closed from its own button', () => {
  useUi.setState({
    toasts: [
      { id: 1, kind: 'error', text: 'first message' },
      { id: 2, kind: 'info', text: 'second message' },
    ],
  })

  const { getAllByRole } = render(<Toasts />)
  const buttons = getAllByRole('button', { name: 'toast.dismissTip' })
  expect(buttons).toHaveLength(2)

  fireEvent.click(buttons[0]!)
  expect(useUi.getState().toasts.map((toast) => toast.id)).toEqual([2])
})

it('renders an action only when the toast provides one and runs it on click', () => {
  const run = vi.fn()
  useUi.setState({
    toasts: [
      { id: 3, kind: 'info', text: 'plain message' },
      { id: 4, kind: 'success', text: 'done', action: { label: 'Undo', run } },
    ],
  })

  const { getAllByRole } = render(<Toasts />)
  expect(getAllByRole('button', { name: 'toast.dismissTip' })).toHaveLength(2)
  const action = getAllByRole('button', { name: 'Undo' })
  expect(action).toHaveLength(1)
  fireEvent.click(action[0]!)
  expect(run).toHaveBeenCalledOnce()
  expect(useUi.getState().toasts.map((toast) => toast.id)).toEqual([3])
})

it('pauses dismissal on keyboard focus even after the pointer leaves', () => {
  vi.useFakeTimers()
  try {
    useUi.getState().toast('keyboard')
    const { getByRole } = render(<Toasts />)
    const button = getByRole('button')
    button.focus()
    fireEvent.mouseLeave(getByRole('status'))
    act(() => { vi.advanceTimersByTime(10000) })
    expect(useUi.getState().toasts).toHaveLength(1)
    button.blur()
    act(() => { vi.advanceTimersByTime(10000) })
    expect(useUi.getState().toasts).toHaveLength(0)
  } finally {
    vi.useRealTimers()
  }
})
