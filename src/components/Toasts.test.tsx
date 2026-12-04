// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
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
