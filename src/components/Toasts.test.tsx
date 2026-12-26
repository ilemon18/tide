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

it.each(['warning', 'error'] as const)('copies a %s without dismissing it or stacking a toast', async kind => {
  const writeText = vi.fn().mockResolvedValue(undefined)
  const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
  try {
    useUi.setState({ toasts: [{ id: 1, kind, text: 'first line\nsecond line' }] })
    const view = render(<Toasts />)
    fireEvent.click(view.getByText(/first line/))
    fireEvent.click(view.getByRole('button', { name: 'agent.copy.text' }))
    expect(await view.findByRole('button', { name: 'agent.copied' })).toBeTruthy()
    expect(writeText).toHaveBeenCalledWith('first line\nsecond line')
    expect(useUi.getState().toasts.map(item => item.id)).toEqual([1])
  } finally {
    if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard)
    else Reflect.deleteProperty(navigator, 'clipboard')
  }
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

it('coalesces notification history without retaining transient actions after dismissal', () => {
  const ui = useUi.getState()
  ui.clearNotifications()
  for (let i = 0; i < 2; i++) {
    ui.toast('offline', 'error', { label: 'Open', run: vi.fn() })
    ui.dismissToast(useUi.getState().toasts.at(-1)!.id)
  }
  const rows = useUi.getState().notifications
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({ text: 'offline', count: 2, kind: 'error' })
  expect(rows[0]).not.toHaveProperty('action')
  ui.clearNotifications()
  expect(useUi.getState().notifications).toEqual([])
})

it('closes and forgets disabled history while keeping immediate errors visible', () => {
  const ui = useUi.getState()
  ui.toast('before')
  ui.setOverlay('notifications')
  try {
    ui.setNotificationsEnabled(false)
    expect(useUi.getState().overlay).toBeNull()
    ui.setOverlay('notifications')
    ui.toast('offline', 'error')
    expect(useUi.getState()).toMatchObject({ overlay: null, notifications: [] })
    expect(useUi.getState().toasts.at(-1)?.text).toBe('offline')
  } finally {
    ui.setNotificationsEnabled(true)
    useUi.getState().toasts.forEach(toast => ui.dismissToast(toast.id))
  }
})
