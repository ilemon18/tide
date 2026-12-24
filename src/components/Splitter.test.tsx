// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Splitter } from './Splitter'

afterEach(cleanup)

it('resizes along one axis and resets only on explicit double click', () => {
  const drag = vi.fn(), reset = vi.fn(), commit = vi.fn()
  const { getByRole } = render(<Splitter direction="v" resize={{ label: 'Width', value: 240, reset }}
    onDrag={drag} onCommit={commit} />)
  const handle = getByRole('separator')
  fireEvent.keyDown(handle, { key: 'ArrowUp' })
  fireEvent.keyDown(handle, { key: 'ArrowRight', shiftKey: true })
  expect(drag.mock.calls).toEqual([[50]])
  expect(reset).not.toHaveBeenCalled()
  fireEvent.doubleClick(handle)
  expect(reset).toHaveBeenCalledOnce()
  expect(commit).toHaveBeenCalledTimes(2)
})
