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
