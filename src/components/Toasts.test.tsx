// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

vi.mock('../i18n', () => ({ useT: () => (key: string) => key }))

import { useUi } from '../store/ui'
import { Toasts } from './Toasts'

afterEach(() => {
  cleanup()
  useUi.setState({ toasts: [] })
})

it('wraps a long path inside the notification card', () => {
  useUi.setState({
    toasts: [{
      id: 1,
      kind: 'error',
      text: 'File or folder not found: apps/ds/src/pages/DriverManageCenter/modal/AddOrEditModal.tsx',
    }],
  })

  const { getByRole } = render(<Toasts />)
  const text = getByRole('alert').querySelector<HTMLElement>('.whitespace-pre-wrap')

  expect(text).not.toBeNull()
  expect(text!.className).toContain('min-w-0')
  expect(text!.className).toContain('[overflow-wrap:anywhere]')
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

it('uses the theme warning tone for warning notifications', () => {
  useUi.setState({ toasts: [{ id: 1, kind: 'warning', text: 'Action could not start' }] })

  const { getByRole } = render(<Toasts />)
  const icon = getByRole('status').querySelector('svg')

  expect(icon?.getAttribute('class')).toContain('text-warning')
})
