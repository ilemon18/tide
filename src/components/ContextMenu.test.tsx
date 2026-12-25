// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ContextMenu } from './ContextMenu'

afterEach(cleanup)

it('filters searchable menu entries and selects the first match with the keyboard', () => {
  const selectBeta = vi.fn()
  render(
    <ContextMenu
      x={20}
      y={30}
      onClose={vi.fn()}
      searchLabel="Projects"
      items={[
        { label: 'Alpha', onClick: vi.fn() },
        { label: 'Beta', onClick: selectBeta },
      ]}
    />,
  )

  const search = screen.getByRole('textbox', { name: 'Projects' })
  fireEvent.change(search, { target: { value: 'bet' } })
  expect(screen.queryByRole('button', { name: 'Alpha' })).toBeNull()
  expect(screen.getByRole('button', { name: 'Beta' })).toBeDefined()

  fireEvent.keyDown(search, { key: 'Enter' })
  expect(selectBeta).toHaveBeenCalledOnce()
  selectBeta.mockClear()
  fireEvent.keyDown(search, { key: 'ArrowDown' })
  fireEvent.keyDown(search, { key: 'Enter', isComposing: true })
  expect(selectBeta).not.toHaveBeenCalled()
  fireEvent.keyDown(search, { key: 'Enter' })
  expect(selectBeta).toHaveBeenCalledOnce()
})

it('keeps the rendered range stable within a row and follows large scrolls', () => {
  const onRender = vi.fn()
  const items = Array.from({ length: 500 }, (_, i) => ({ label: `Item ${i}`, onClick: vi.fn() }))
  render(
    <React.Profiler id="menu" onRender={onRender}>
      <ContextMenu x={10} y={10} maxHeight={200} items={items} onClose={vi.fn()} />
    </React.Profiler>,
  )
  const menu = screen.getByRole('menu')
  onRender.mockClear()
  fireEvent.scroll(menu, { target: { scrollTop: 3 } })
  fireEvent.scroll(menu, { target: { scrollTop: 15 } })
  expect(onRender).not.toHaveBeenCalled()
  fireEvent.scroll(menu, { target: { scrollTop: 2800 } })
  expect(screen.getByRole('button', { name: 'Item 100' })).toBeTruthy()
})
