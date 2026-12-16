// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Splitter } from './Splitter'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('uses the block gutter tone without changing incremental drag deltas', () => {
  const onDrag = vi.fn()
  const onCommit = vi.fn()
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callback(0)
    return 1
  })
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  const { container } = render(
    <Splitter direction="v" tone="block" onDrag={onDrag} onCommit={onCommit} />,
  )
  const handle = container.firstElementChild as HTMLElement
  handle.setPointerCapture = vi.fn()
  handle.releasePointerCapture = vi.fn()
  handle.hasPointerCapture = vi.fn(() => true)
  expect(handle.getAttribute('data-tone')).toBe('block')

  fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 10 })
  fireEvent.pointerMove(handle, { pointerId: 1, clientX: 26 })
  fireEvent.pointerUp(handle, { pointerId: 1, clientX: 26 })

  expect(onDrag).toHaveBeenCalledExactlyOnceWith(16)
  expect(onCommit).toHaveBeenCalledOnce()
})
