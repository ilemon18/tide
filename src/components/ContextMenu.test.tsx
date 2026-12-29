// @vitest-environment jsdom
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

it('keeps the first item visible on small scrolls and loads distant items on demand', () => {
  const items = Array.from({ length: 500 }, (_, i) => ({ label: `Item ${i}`, onClick: vi.fn() }))
  render(<ContextMenu x={10} y={10} maxHeight={200} items={items} onClose={vi.fn()} />)
  const menu = screen.getByRole('menu')
  expect(screen.queryByRole('button', { name: 'Item 100' })).toBeNull()
  fireEvent.scroll(menu, { target: { scrollTop: 3 } })
  fireEvent.scroll(menu, { target: { scrollTop: 15 } })
  expect(screen.getByRole('button', { name: 'Item 0' })).toBeTruthy()
  fireEvent.scroll(menu, { target: { scrollTop: 2800 } })
  expect(screen.getByRole('button', { name: 'Item 100' })).toBeTruthy()
})
